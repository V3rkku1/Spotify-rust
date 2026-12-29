//! Runs Spotify Soloist, Spotify's official headless player, and bridges its local WebSocket.
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex as StdMutex},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{Mutex, mpsc},
    task::JoinHandle,
};
use tokio_tungstenite::tungstenite::Message;

/// Spotify's own server. Soloist may not be redistributed, so each computer downloads it from there.
const SOURCE: &str = if cfg!(windows) {
    "https://soloist-builds.spotifycdn.com/soloist_release_windows_x86_64.zip"
} else {
    "https://soloist-builds.spotifycdn.com/soloist_release_x86_64.tar.gz"
};
const EXE: &str = if cfg!(windows) { "soloist.exe" } else { "soloist" };

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub soloist: Option<PathBuf>,
    /// When Kaiku last downloaded Soloist, in Unix seconds. Builds expire after 90 days.
    pub fetched: u64,
    /// A Soloist API key has been saved.
    pub key: bool,
    pub normalization: String,
    pub exclusive: bool,
    /// The last volume chosen here, 0 to 100. Soloist forgets its own and starts at 40.
    pub volume: Option<u8>,
    /// Closing the window keeps the music playing in the tray.
    pub tray: bool,
    /// Spotify's shortcuts open Kaiku.
    pub stand_in: bool,
    /// Go quiet while a game fills the screen.
    pub game: bool,
    pub eq: crate::eq::Eq,
    /// Seconds each song fades at its end. 0 is off.
    pub fade: u8,
}

impl Default for Settings {
    fn default() -> Self {
        Self { soloist: None, fetched: 0, key: false, normalization: "auto".into(), exclusive: false, volume: None, tray: true, stand_in: false, game: false, eq: Default::default(), fade: 0 }
    }
}

pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()
}

impl Settings {
    /// Ours, and old enough to replace before it stops working.
    pub fn stale(&self) -> bool {
        self.fetched > 0 && now().saturating_sub(self.fetched) > 60 * 86400
    }

    /// The chosen file, else one on PATH.
    pub fn exe(&self) -> Option<PathBuf> {
        self.soloist.clone().filter(|p| p.is_file()).or_else(|| {
            std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(EXE)).find(|p| p.is_file())
        })
    }
}

type Emit = Arc<dyn Fn(Value) + Send + Sync>;

/// The way to the page, and what was said before it could listen. None once it does.
struct Page {
    tell: Emit,
    missed: StdMutex<Option<Vec<Value>>>,
}

struct Running {
    tx: mpsc::UnboundedSender<Value>,
    task: JoinHandle<()>,
    /// Dropped first, while Soloist's volume can still be given back.
    #[cfg(windows)]
    live: Option<crate::eq::Live>,
}

pub struct Soloist {
    data: PathBuf,
    emit: Emit,
    page: Arc<Page>,
    running: Mutex<Option<Running>>,
    pub eq: Arc<crate::eq::Control>,
}

pub fn check_key(key: &str) -> Result<&str, String> {
    let key = key.trim();
    let ok = !key.is_empty() && key.len() <= 4096 && key.bytes().all(|b| b.is_ascii_graphic());
    ok.then_some(key).ok_or_else(|| "That doesn't look like a player key. Copy it again.".into())
}

fn command(exe: &Path) -> Command {
    let mut c = Command::new(exe);
    c.kill_on_drop(true);
    #[cfg(windows)]
    c.creation_flags(0x08000000); // CREATE_NO_WINDOW
    c
}

impl Soloist {
    /// `early`: the player starts before the page has loaded, so keep its events until `catch_up`.
    pub fn new(data: PathBuf, tell: Emit, early: bool) -> Self {
        let page = Arc::new(Page { tell, missed: StdMutex::new(early.then(Vec::new)) });
        let to = page.clone();
        let emit: Emit = Arc::new(move |e| match to.missed.lock().unwrap().as_mut() {
            Some(missed) => missed.push(e),
            None => (to.tell)(e),
        });
        Self { data, emit, page, running: Default::default(), eq: Default::default() }
    }

    /// The page listens now: tell it what it missed. True if the player was started early, so it needs no other start.
    pub fn catch_up(&self) -> bool {
        // Held while telling, so newer events can't overtake.
        let mut missed = self.page.missed.lock().unwrap();
        let early = missed.is_some();
        missed.take().into_iter().flatten().for_each(|e| (self.page.tell)(e));
        early
    }

    pub async fn start_early(&self, s: &Settings) {
        if let Err(e) = self.start(s).await {
            (self.emit)(json!({"type": "engine", "state": "stopped", "message": e}));
        }
    }

    /// Downloads the current Soloist from Spotify and returns the program. The old one plays on until the new one is here.
    pub async fn download(&self) -> Result<PathBuf, String> {
        let text = |e: reqwest::Error| format!("Can't download the player: {}", e.without_url());
        let mut r = crate::spotify::HTTP.get(SOURCE).timeout(Duration::from_secs(600)).send().await.and_then(|r| r.error_for_status()).map_err(text)?;
        let (total, mut data, mut told) = (r.content_length().unwrap_or(0), Vec::new(), 0);
        while let Some(chunk) = r.chunk().await.map_err(text)? {
            data.extend_from_slice(&chunk);
            if data.len() > 200_000_000 {
                return Err("The player download is far too large. Try again later.".into());
            }
            if data.len() - told > 500_000 {
                told = data.len();
                (self.emit)(json!({"type": "download", "received": told, "total": total}));
            }
        }
        let dir = self.data.with_file_name("soloist-app");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let archive = dir.join("download");
        std::fs::write(&archive, data).map_err(|e| format!("Can't save the player: {e}"))?;
        let exe = self.install(&archive).await;
        let _ = std::fs::remove_file(&archive);
        exe
    }

    /// Extracts a downloaded archive into the app's own folder and returns the program in it.
    async fn install(&self, archive: &Path) -> Result<PathBuf, String> {
        self.stop().await; // Windows can't replace a running program
        let dir = self.data.with_file_name("soloist-app");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // Windows 10+ ships a tar that also reads zip. Name it in full: Git's tar, often first on PATH, can't.
        let tar = match std::env::var_os("SystemRoot") {
            Some(root) if cfg!(windows) => PathBuf::from(root).join("System32").join("tar.exe"),
            _ => "tar".into(),
        };
        let out = command(&tar).arg("-xf").arg(archive).arg("-C").arg(&dir).output().await.map_err(|e| format!("Can't extract the download: {e}"))?;
        if !out.status.success() {
            return Err(format!("Can't unpack the player. Try again. {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        let inner = std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten().map(|e| e.path());
        std::iter::once(dir.clone()).chain(inner).map(|d| d.join(EXE)).find(|p| p.is_file()).ok_or_else(|| format!("Spotify's download has no {EXE} in it."))
    }

    pub async fn save_key(&self, exe: &Path, key: &str) -> Result<(), String> {
        let key = check_key(key)?;
        self.stop().await;
        std::fs::create_dir_all(&self.data).map_err(|e| e.to_string())?;
        // Over stdin: arguments show up in process lists.
        let mut child = command(exe)
            .args(["setup-api-key", "--data-dir"])
            .arg(&self.data)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Can't run Soloist: {e}"))?;
        let mut stdin = child.stdin.take().expect("piped");
        // A failed write means Soloist quit early; its exit status below says why.
        let _ = stdin.write_all(format!("{key}\n").as_bytes()).await;
        drop(stdin);
        let out = tokio::time::timeout(Duration::from_secs(20), child.wait_with_output())
            .await
            .map_err(|_| "Soloist didn't answer.")?
            .map_err(|e| e.to_string())?;
        out.status.success().then_some(()).ok_or_else(|| format!("Soloist refused the key: {}", String::from_utf8_lossy(&out.stderr).trim()))
    }

    pub async fn start(&self, s: &Settings) -> Result<(), String> {
        let exe = s.exe().ok_or("Soloist isn't set up yet.")?;
        let mut running = self.running.lock().await;
        Self::end(running.take()).await;
        std::fs::create_dir_all(&self.data).map_err(|e| e.to_string())?;
        let port = self.data.join("ws.port");
        self.clear_orphan(&port).await;
        let _ = std::fs::remove_file(&port);

        let mut cmd = command(&exe);
        cmd.args(["--device-name", "Kaiku", "--ws", "127.0.0.1:0", "--volume-normalization", &s.normalization, "--data-dir"]).arg(&self.data);
        if let Some(v) = s.volume {
            cmd.args(["--initial-volume", &v.min(100).to_string()]);
        }
        if s.exclusive {
            cmd.arg("--exclusive");
        }
        let child = cmd
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Can't run Soloist: {e}"))?;
        // Exclusive output bypasses Windows' mixer, so there's nothing to record.
        #[cfg(windows)]
        let live = child.id().filter(|_| !s.exclusive).map(|pid| {
            let emit = self.emit.clone();
            crate::eq::Live::start(pid, self.eq.clone(), self.data.join("volume-lowered"), move |e| emit(json!({"type": "error", "message": e})))
        });
        let (tx, rx) = mpsc::unbounded_channel();
        let (eq, emit) = (self.eq.clone(), self.emit.clone());
        let told: Emit = Arc::new(move |e| { eq.hear(&e); emit(e) });
        let task = tokio::spawn(run(child, port, rx, told));
        *running = Some(Running {
            tx,
            task,
            #[cfg(windows)]
            live,
        });
        Ok(())
    }

    /// If Kaiku was killed, its Soloist lives on and locks the data directory. End it.
    async fn clear_orphan(&self, port: &Path) {
        let read = |p: &Path| std::fs::read_to_string(p).ok().and_then(|s| s.trim().parse::<u32>().ok());
        let (Some(port), Some(pid)) = (read(port), read(&self.data.join("soloist.pid"))) else { return };
        let alive = async || tokio::net::TcpStream::connect(("127.0.0.1", port as u16)).await.is_ok();
        // An answering port shows the files are current, so the pid isn't some other program's by now.
        if !alive().await {
            return;
        }
        let mut kill = if cfg!(windows) { command(Path::new("taskkill")) } else { command(Path::new("kill")) };
        if cfg!(windows) {
            kill.args(["/F", "/PID"]);
        }
        let _ = kill.arg(pid.to_string()).status().await;
        for _ in 0..50 {
            if !alive().await {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await; // the lock goes just after the port
    }

    pub async fn stop(&self) {
        Self::end(self.running.lock().await.take()).await;
    }

    /// Waits until the process is gone: the next one needs the same data directory.
    async fn end(r: Option<Running>) {
        if let Some(r) = r {
            #[cfg(windows)]
            drop(r.live);
            let Running { tx, task, .. } = r;
            drop(tx);
            let _ = task.await;
        }
    }

    pub async fn send(&self, mut cmd: Value) -> Result<(), String> {
        cmd["type"] = "command".into();
        let r = self.running.lock().await;
        r.as_ref().and_then(|r| r.tx.send(cmd).ok()).ok_or_else(|| "Player isn't running.".into())
    }
}

fn keep_last(out: Option<impl AsyncRead + Unpin + Send + 'static>, last: &Arc<StdMutex<String>>) -> JoinHandle<()> {
    let last = last.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(out.expect("piped")).lines();
        while let Ok(Some(l)) = lines.next_line().await {
            *last.lock().unwrap() = l;
        }
    })
}

async fn run(mut child: Child, port: PathBuf, mut rx: mpsc::UnboundedReceiver<Value>, emit: Emit) {
    let last = Arc::new(StdMutex::new(String::new()));
    // Soloist logs to stdout, startup errors to stderr. Keep draining both, or it blocks on a full pipe.
    let drains = [keep_last(child.stdout.take(), &last), keep_last(child.stderr.take(), &last)];
    emit(json!({"type": "engine", "state": "starting"}));

    let exit = tokio::select! {
        s = child.wait() => Some(s),
        why = bridge(&port, &mut rx, &emit) => {
            let _ = child.kill().await;
            if let Err(e) = why {
                emit(json!({"type": "engine", "state": "stopped", "message": e}));
                return;
            }
            None
        }
    };
    let message = match exit.map(|s| s.ok().and_then(|s| s.code())) {
        None => String::new(),
        Some(Some(10)) => "This Soloist build has expired (they last 90 days). Kaiku couldn't replace it.".into(),
        Some(code) => {
            for d in drains {
                let _ = tokio::time::timeout(Duration::from_secs(1), d).await;
            }
            let last = last.lock().unwrap();
            if last.contains("API key setup is incomplete") {
                "The player needs your key.".into()
            } else {
                format!("Soloist quit ({}). {last}", code.map_or("killed".into(), |c| format!("code {c}")))
            }
        }
    };
    emit(json!({"type": "engine", "state": "stopped", "message": message}));
}

/// Ok when we were asked to stop, Err when the connection failed.
async fn bridge(port_file: &Path, rx: &mut mpsc::UnboundedReceiver<Value>, emit: &Emit) -> Result<(), String> {
    let mut port = None;
    for _ in 0..750 {
        port = std::fs::read_to_string(port_file).ok().and_then(|p| p.trim().parse::<u16>().ok());
        if port.is_some() || rx.is_closed() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    if rx.is_closed() {
        return Ok(());
    }
    let port = port.ok_or("Soloist didn't open its control port.")?;
    let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://127.0.0.1:{port}")).await.map_err(|e| format!("Can't reach Soloist: {e}"))?;
    emit(json!({"type": "engine", "state": "running"}));
    loop {
        tokio::select! {
            cmd = rx.recv() => match cmd {
                Some(c) => ws.send(Message::text(c.to_string())).await.map_err(|e| e.to_string())?,
                None => return Ok(()),
            },
            msg = ws.next() => match msg {
                Some(Ok(Message::Text(t))) => if let Ok(v) = serde_json::from_str(&t) { emit(v) },
                Some(Ok(Message::Close(_))) | None => return Err("Soloist closed the connection.".into()),
                Some(Ok(_)) => {}
                Some(Err(e)) => return Err(e.to_string()),
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fake(name: &str, script: &str) -> (Settings, PathBuf) {
        let d = std::env::temp_dir().join(format!("kaiku-solo-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let exe = d.join("fake");
        std::fs::write(&exe, format!("#!/bin/sh\n{script}")).unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        (Settings { soloist: Some(exe), ..Default::default() }, d.join("data"))
    }

    fn player(data: PathBuf) -> (Soloist, mpsc::UnboundedReceiver<Value>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Soloist::new(data, Arc::new(move |v| drop(tx.send(v))), false), rx)
    }

    #[tokio::test]
    async fn bridges_commands_and_events() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            let mut ws = tokio_tungstenite::accept_async(l.accept().await.unwrap().0).await.unwrap();
            while let Some(Ok(m)) = ws.next().await { let _ = ws.send(m).await; }
        });
        let (s, data) = fake("bridge", &format!("echo {port} > {}/data/ws.port; exec sleep 60", "$(dirname $0)"));
        let (p, mut rx) = player(data);
        p.start(&s).await.unwrap();
        assert_eq!(rx.recv().await.unwrap()["state"], "starting");
        assert_eq!(rx.recv().await.unwrap()["state"], "running");
        p.send(json!({"command": "pause"})).await.unwrap();
        assert_eq!(rx.recv().await.unwrap(), json!({"type": "command", "command": "pause"}));
        p.stop().await;
        assert_eq!(rx.recv().await.unwrap()["state"], "stopped");
        assert!(p.send(json!({})).await.is_err());
    }

    #[tokio::test]
    async fn starts_at_the_last_volume() {
        let (s, data) = fake("volume", "echo \"$*\" >&2; exit 3");
        let (p, mut rx) = player(data);
        p.start(&Settings { volume: Some(17), ..s }).await.unwrap();
        rx.recv().await.unwrap();
        assert!(rx.recv().await.unwrap()["message"].as_str().unwrap().contains("--initial-volume 17"));
        assert_eq!(serde_json::from_str::<Settings>("{}").unwrap().volume, None); // settings from older versions
    }

    #[tokio::test]
    async fn an_early_start_waits_for_the_page() {
        let (s, data) = fake("early", "exit 10");
        let (tx, mut rx) = mpsc::unbounded_channel();
        let p = Soloist::new(data, Arc::new(move |v| drop(tx.send(v))), true);
        p.start_early(&s).await;
        p.running.lock().await.take().unwrap().task.await.unwrap();
        assert!(rx.try_recv().is_err(), "nobody listens yet");
        assert!(p.catch_up());
        assert_eq!(rx.try_recv().unwrap()["state"], "starting");
        assert_eq!(rx.try_recv().unwrap()["state"], "stopped");
        assert!(!p.catch_up(), "from now on a start is a start");
        p.start_early(&Settings { soloist: None, ..s }).await;
        assert_eq!(rx.try_recv().unwrap()["message"], "Soloist isn't set up yet.");
    }

    #[test]
    fn replaces_only_our_own_old_builds() {
        let s = |fetched| Settings { fetched, ..Default::default() };
        assert!(!s(0).stale() && !s(now()).stale() && s(now() - 61 * 86400).stale());
    }

    #[tokio::test]
    async fn explains_an_expired_build() {
        let (s, data) = fake("expired", "exit 10");
        let (p, mut rx) = player(data);
        p.start(&s).await.unwrap();
        rx.recv().await.unwrap();
        assert!(rx.recv().await.unwrap()["message"].as_str().unwrap().contains("expired"));
    }

    #[tokio::test]
    async fn key_goes_over_stdin() {
        let (s, data) = fake("key", "read k; echo \"$k\" > \"$3/key\"; echo \"$@\" > \"$3/args\"");
        let (p, _rx) = player(data.clone());
        p.save_key(s.soloist.as_ref().unwrap(), " abc123 ").await.unwrap();
        assert_eq!(std::fs::read_to_string(data.join("key")).unwrap().trim(), "abc123");
        assert!(!std::fs::read_to_string(data.join("args")).unwrap().contains("abc123"));
        assert!(p.save_key(s.soloist.as_ref().unwrap(), "two words").await.is_err());
    }
}

/// Runs everywhere: the one check that Spotify's real download unpacks on this system.
#[cfg(test)]
#[tokio::test]
async fn downloads_the_real_player() {
    let dir = std::env::temp_dir().join(format!("kaiku-download-{}", std::process::id()));
    let p = Soloist::new(dir.join("data"), Arc::new(|_| {}), false);
    // Twice: renewing replaces the files already there.
    for _ in 0..2 {
        assert!(p.download().await.unwrap().is_file());
    }
    let _ = std::fs::remove_dir_all(dir);
}
