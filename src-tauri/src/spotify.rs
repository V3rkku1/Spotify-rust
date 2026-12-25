//! Web API access: PKCE login, token refresh, rate-limit handling. Tokens never reach the UI.
// skipped: rspotify/oauth2 crates. Two form POSTs and one generic request cover everything.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex as Lock},
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::Mutex,
};

/// One client for the whole app. Each new one reads the system's certificates and opens its own connections.
pub static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("TLS setup"));

const SCOPES: &str = "user-read-private user-read-playback-state user-modify-playback-state \
user-read-currently-playing user-read-recently-played user-read-playback-position user-top-read \
user-library-read user-library-modify user-follow-read user-follow-modify playlist-read-private \
playlist-read-collaborative playlist-modify-private playlist-modify-public ugc-image-upload";

#[derive(Debug, Serialize)]
pub struct ApiError {
    pub status: u16,
    pub message: String,
}

fn err(status: u16, message: impl Into<String>) -> ApiError {
    ApiError { status, message: message.into() }
}

impl From<reqwest::Error> for ApiError {
    fn from(e: reqwest::Error) -> Self {
        err(0, format!("Can't reach Spotify: {}", e.without_url()))
    }
}

#[derive(Default, Serialize, Deserialize)]
struct Stored {
    client_id: String,
    refresh_token: String,
}

#[derive(Default)]
struct Tokens {
    access: String,
    expires: Option<Instant>,
}

pub struct Spotify {
    accounts: String,
    api: String,
    file: PathBuf,
    /// Never held while waiting for Spotify, so the window can always ask who is signed in.
    stored: Lock<Stored>,
    tokens: Mutex<Tokens>,
    blocked: Mutex<HashMap<String, Instant>>,
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
}

/// Writes a file only its owner can read, replacing the old one in one step.
pub fn write_private(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_extension("tmp");
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    let mut f = opts.open(&tmp)?;
    f.write_all(data)?;
    f.sync_all()?;
    std::fs::rename(tmp, path)
}

fn random() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 48]>())
}

/// Pulls `code` out of the browser's callback request, only if `state` is ours.
fn callback_code(request: &str, state: &str) -> Option<Result<String, String>> {
    let target = request.strip_prefix("GET ")?.split(' ').next()?;
    let url = reqwest::Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    let q: HashMap<_, _> = url.query_pairs().into_owned().collect();
    if url.path() != "/callback" || q.get("state").map(String::as_str) != Some(state) {
        return None;
    }
    Some(match q.get("code") {
        Some(c) => Ok(c.clone()),
        None => Err(q.get("error").cloned().unwrap_or_else(|| "login failed".into())),
    })
}

impl Spotify {
    pub fn new(dir: &Path) -> Self {
        Self::with_hosts(dir, "https://accounts.spotify.com", "https://api.spotify.com/v1")
    }

    fn with_hosts(dir: &Path, accounts: &str, api: &str) -> Self {
        let file = dir.join("login.json");
        let stored = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self {
            accounts: accounts.into(),
            api: api.into(),
            file,
            stored: Lock::new(stored),
            tokens: Default::default(),
            blocked: Default::default(),
        }
    }

    /// (client id, logged in)
    pub fn status(&self) -> (String, bool) {
        let s = self.stored.lock().unwrap();
        (s.client_id.clone(), !s.refresh_token.is_empty())
    }

    /// Fetches the token and connects while the window still loads, so the first page doesn't wait for either.
    pub async fn warm(&self) {
        if self.status().1 {
            let _ = tokio::join!(self.access(None), HTTP.get(&self.api).send()); // the second is refused without a token, and only connects
        }
    }

    pub async fn login(&self, client_id: &str, open: impl FnOnce(&str) -> Result<(), String>) -> Result<(), ApiError> {
        if client_id.len() != 32 || !client_id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(err(400, "A Client ID is 32 letters and digits. Copy it from your app in the Spotify dashboard."));
        }
        self.check_client(client_id).await?;
        let io = |e: std::io::Error| err(0, format!("Login listener failed: {e}"));
        let listener = TcpListener::bind("127.0.0.1:0").await.map_err(io)?;
        let redirect = format!("http://127.0.0.1:{}/callback", listener.local_addr().map_err(io)?.port());
        let (verifier, state) = (random(), random());
        let url = reqwest::Url::parse_with_params(
            &format!("{}/authorize", self.accounts),
            [
                ("client_id", client_id),
                ("response_type", "code"),
                ("redirect_uri", &redirect),
                ("scope", SCOPES),
                ("state", &state),
                ("code_challenge_method", "S256"),
                ("code_challenge", &URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier))),
            ],
        )
        .expect("static URL");
        open(url.as_str()).map_err(|e| err(0, e))?;

        let wait = async {
            loop {
                let (mut sock, _) = listener.accept().await.map_err(io)?;
                let mut buf = vec![0; 8192];
                // Browsers open spare connections that never send anything; don't hang on them.
                let Ok(Ok(n)) = tokio::time::timeout(Duration::from_secs(2), sock.read(&mut buf)).await else { continue };
                let found = callback_code(&String::from_utf8_lossy(&buf[..n]), &state);
                let body = match &found {
                    Some(Ok(_)) => "Signed in. You can close this tab and go back to Kaiku.",
                    Some(Err(_)) => "Sign-in was cancelled. Go back to Kaiku to try again.",
                    None => "Nothing here.",
                };
                let _ = sock
                    .write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes())
                    .await;
                if let Some(r) = found {
                    return r.map_err(|e| err(401, format!("Spotify said: {e}")));
                }
            }
        };
        let code = tokio::time::timeout(Duration::from_secs(300), wait)
            .await
            .map_err(|_| err(401, "Login timed out. Try again."))??;

        let mut t = self.tokens.lock().await;
        *self.stored.lock().unwrap() = Stored { client_id: client_id.into(), refresh_token: String::new() };
        self.exchange(&mut t, &[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &redirect), ("code_verifier", &verifier)])
            .await
    }

    /// Spotify answers a made-up code differently when it doesn't know the Client ID. Better to hear that here than on a browser page.
    async fn check_client(&self, client_id: &str) -> Result<(), ApiError> {
        let form = [("grant_type", "authorization_code"), ("code", "check"), ("redirect_uri", "http://127.0.0.1:8000/callback"), ("client_id", client_id), ("code_verifier", "check")];
        let reply = HTTP.post(format!("{}/api/token", self.accounts)).form(&form).send().await?.text().await?;
        if serde_json::from_str::<Value>(&reply).is_ok_and(|v| v["error"] == "invalid_client") {
            return Err(err(400, "Spotify doesn't know that Client ID. Copy it again from your app's page."));
        }
        Ok(())
    }

    async fn exchange(&self, t: &mut Tokens, form: &[(&str, &str)]) -> Result<(), ApiError> {
        let mut form = form.to_vec();
        let id = self.status().0;
        form.push(("client_id", &id));
        let r = HTTP.post(format!("{}/api/token", self.accounts)).form(&form).send().await?;
        let status = r.status();
        if !status.is_success() {
            let body: Value = r.json().await.unwrap_or_default();
            if body["error"] == "invalid_grant" {
                t.access.clear();
                self.keep(|s| s.refresh_token.clear())?;
                return Err(err(401, "Login expired. Sign in again."));
            }
            // Anything else may pass: keep the refresh token.
            let why = body["error_description"].as_str().or(body["error"].as_str()).unwrap_or("no reason given");
            return Err(err(503, format!("Spotify login service: {why} ({status})")));
        }
        let r: TokenReply = r.json().await?;
        t.access = r.access_token;
        t.expires = Some(Instant::now() + Duration::from_secs(r.expires_in.saturating_sub(60)));
        if let Some(new) = r.refresh_token {
            self.keep(|s| s.refresh_token = new)?;
        }
        Ok(())
    }

    fn keep(&self, change: impl FnOnce(&mut Stored)) -> Result<(), ApiError> {
        let mut s = self.stored.lock().unwrap();
        change(&mut s);
        write_private(&self.file, &serde_json::to_vec(&*s).unwrap()).map_err(|e| err(0, format!("Can't save login: {e}")))
    }

    pub async fn logout(&self) -> Result<(), ApiError> {
        *self.tokens.lock().await = Tokens::default();
        self.keep(|s| s.refresh_token.clear())
    }

    /// A valid access token. The lock makes parallel requests share one refresh, since refresh tokens can rotate.
    async fn access(&self, rejected: Option<&str>) -> Result<String, ApiError> {
        let mut t = self.tokens.lock().await;
        let refresh = self.stored.lock().unwrap().refresh_token.clone();
        if refresh.is_empty() {
            return Err(err(401, "Sign in first."));
        }
        if t.expires.is_none_or(|e| e <= Instant::now()) || rejected == Some(&t.access) {
            self.exchange(&mut t, &[("grant_type", "refresh_token"), ("refresh_token", &refresh)]).await?;
        }
        Ok(t.access.clone())
    }

    /// `jpeg` is a base64 image; it replaces the JSON body (playlist covers).
    pub async fn request(&self, method: &str, path: &str, body: Option<Value>, jpeg: Option<String>) -> Result<Value, ApiError> {
        if !path.starts_with('/') {
            return Err(err(400, "bad path"));
        }
        let method: reqwest::Method = method.parse().map_err(|_| err(400, "bad method"))?;
        // Limits are per endpoint group and unpublished; method + first two segments is close enough.
        let route = path.split('?').next().unwrap_or("").split('/').take(3).collect::<Vec<_>>().join("/");
        let bucket = format!("{method}{route}");
        if let Some(until) = self.blocked.lock().await.get(&bucket)
            && let Some(left) = until.checked_duration_since(Instant::now())
        {
            return Err(limit(left.as_secs()));
        }
        let mut token = self.access(None).await?;
        let (mut refreshed, mut tries) = (false, 0);
        loop {
            let mut r = HTTP.request(method.clone(), format!("{}{path}", self.api)).bearer_auth(&token);
            r = match (&jpeg, &body) {
                (Some(j), _) => r.header("Content-Type", "image/jpeg").body(j.clone()),
                (_, Some(b)) => r.json(b),
                // Spotify rejects empty writes that lack a Content-Length.
                _ if method != "GET" => r.header("Content-Length", "0"),
                _ => r,
            };
            let r = r.send().await?;
            let status = r.status().as_u16();
            let retry = r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
            // Some player endpoints answer 200 with an empty or non-JSON body.
            let value: Value = serde_json::from_slice(&r.bytes().await?).unwrap_or_default();
            match status {
                200..300 => return Ok(value),
                401 if !refreshed => {
                    refreshed = true;
                    token = self.access(Some(&token)).await?;
                }
                429 => {
                    let wait = retry.unwrap_or(2);
                    if value["error"]["reason"] == "QUOTA_EXCEEDED" || wait > 10 || tries == 3 {
                        self.blocked.lock().await.insert(bucket, Instant::now() + Duration::from_secs(wait));
                        return Err(limit(wait));
                    }
                    tries += 1;
                    tokio::time::sleep(Duration::from_secs(wait)).await;
                }
                _ => {
                    let msg = value["error"]["message"].as_str().unwrap_or("Request failed");
                    return Err(err(status, msg));
                }
            }
        }
    }
}

fn limit(secs: u64) -> ApiError {
    let wait = if secs < 90 { format!("{} s", secs.max(1)) } else { format!("{} min", secs.div_ceil(60)) };
    err(429, format!("Spotify request limit reached. Try again in {wait}."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as M};

    /// Serves canned replies in order and records the requests.
    async fn server(replies: Vec<(u16, &'static str, &'static str)>) -> (String, Arc<M<Vec<String>>>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        let seen = Arc::new(M::new(vec![]));
        let log = seen.clone();
        tokio::spawn(async move {
            for (code, headers, body) in replies {
                let (mut s, _) = l.accept().await.unwrap();
                let mut buf = vec![0; 8192];
                let mut n = 0;
                loop {
                    n += s.read(&mut buf[n..]).await.unwrap();
                    let text = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                    let Some((head, rest)) = text.split_once("\r\n\r\n") else { continue };
                    let len = head.lines().find_map(|l| l.strip_prefix("content-length: ")).map_or(0, |v| v.parse().unwrap());
                    if rest.len() >= len { break }
                }
                log.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).into());
                s.write_all(format!("HTTP/1.1 {code} X\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await.unwrap();
            }
        });
        (url, seen)
    }

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("kaiku-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("login.json"), r#"{"client_id":"c","refresh_token":"old"}"#).unwrap();
        d
    }

    #[tokio::test]
    async fn refreshes_rotates_and_retries() {
        let d = dir("rotate");
        let (url, seen) = server(vec![
            (200, "", r#"{"access_token":"a1","expires_in":3600,"refresh_token":"new"}"#),
            (401, "", "{}"),
            (200, "", r#"{"access_token":"a2","expires_in":3600}"#),
            (429, "Retry-After: 0\r\n", "{}"),
            (200, "", r#"{"ok":true}"#),
        ]).await;
        let s = Spotify::with_hosts(&d, &url, &url);
        assert_eq!(s.request("GET", "/me", None, None).await.unwrap()["ok"], true);
        let seen = seen.lock().unwrap();
        assert!(seen[0].contains("refresh_token=old"));
        assert!(seen[2].contains("refresh_token=new"));
        assert!(seen[4].to_lowercase().contains("bearer a2"));
        assert!(std::fs::read_to_string(d.join("login.json")).unwrap().contains("new"));
    }

    #[tokio::test]
    async fn quota_blocks_without_asking_again() {
        let (url, seen) = server(vec![
            (200, "", r#"{"access_token":"a","expires_in":3600}"#),
            (429, "Retry-After: 600\r\n", r#"{"error":{"reason":"QUOTA_EXCEEDED"}}"#),
        ]).await;
        let s = Spotify::with_hosts(&dir("quota"), &url, &url);
        for _ in 0..2 {
            assert_eq!(s.request("GET", "/search?q=x", None, None).await.unwrap_err().status, 429);
        }
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn only_a_dead_token_logs_out() {
        for (reply, kept) in [(r#"{"error":"server_error"}"#, true), (r#"{"error":"invalid_grant"}"#, false)] {
            let (url, _) = server(vec![(400, "", reply)]).await;
            let s = Spotify::with_hosts(&dir(if kept { "keep" } else { "drop" }), &url, &url);
            assert!(s.request("GET", "/me", None, None).await.is_err());
            assert_eq!(s.status().1, kept);
        }
    }

    #[tokio::test]
    async fn an_unknown_client_id_never_opens_the_browser() {
        let (url, _) = server(vec![(400, "", r#"{"error":"invalid_client"}"#), (400, "", r#"{"error":"invalid_grant"}"#)]).await;
        let sp = Spotify::with_hosts(&dir("client"), &url, &url);
        let id = "a".repeat(32);
        assert!(sp.login(&id, |_| panic!("opened")).await.unwrap_err().message.contains("doesn't know"));
        assert_eq!(sp.login(&id, |_| Err("opened".into())).await.unwrap_err().message, "opened");
    }

    #[test]
    fn callback_needs_our_state() {
        assert_eq!(callback_code("GET /callback?code=x&state=s HTTP/1.1", "s"), Some(Ok("x".into())));
        assert_eq!(callback_code("GET /callback?code=x&state=evil HTTP/1.1", "s"), None);
        assert_eq!(callback_code("GET /favicon.ico HTTP/1.1", "s"), None);
        assert_eq!(callback_code("GET /callback?error=access_denied&state=s HTTP/1.1", "s"), Some(Err("access_denied".into())));
    }

    #[tokio::test]
    async fn warms_up_without_blocking_the_window() {
        // A login server that never answers must not hold up the question who is signed in.
        let silent = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let s = Spotify::with_hosts(&dir("silent"), &format!("http://{}", silent.local_addr().unwrap()), "http://127.0.0.1:9");
        tokio::select! {
            _ = s.warm() => panic!("nobody answered"),
            _ = async { silent.accept().await.unwrap(); assert_eq!(s.status(), ("c".into(), true)) } => {}
        }

        // The token it fetched is the one the first page uses.
        let (accounts, asked) = server(vec![(200, "", r#"{"access_token":"a1","expires_in":3600}"#)]).await;
        let (api, _seen) = server(vec![(401, "", "{}"), (200, "", r#"{"ok":true}"#)]).await;
        let s = Spotify::with_hosts(&dir("warm"), &accounts, &api);
        s.warm().await;
        assert_eq!(s.request("GET", "/me", None, None).await.unwrap()["ok"], true);
        assert_eq!(asked.lock().unwrap().len(), 1);
    }
}
