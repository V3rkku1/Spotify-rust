//! Updates from this project's public GitHub releases, checked against the SHA-256 GitHub lists for each file.
// skipped: tauri-plugin-updater. It needs a signing key; here, whoever controls the GitHub repository is trusted.
use crate::spotify::HTTP;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{path::Path, time::Duration};

/// Leaves out drafts and pre-releases.
const LATEST: &str = "https://api.github.com/repos/V3rkku1/Spotify-rust/releases/latest";
const FILES: &str = "https://github.com/V3rkku1/Spotify-rust/releases/download/";

#[derive(Debug, PartialEq)]
pub struct Update {
    pub version: String,
    url: String,
    sha256: String,
}

fn numbers(version: &str) -> Option<Vec<u64>> {
    let n: Vec<u64> = version.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    (n.len() == 3).then_some(n)
}

/// The update in GitHub's answer. None when it isn't newer than `current`.
fn pick(release: &Value, current: &str) -> Result<Option<Update>, String> {
    let version = release["tag_name"].as_str().unwrap_or("").trim_start_matches('v');
    let new = numbers(version).ok_or("The newest release on GitHub has no version number.")?;
    if Some(new) <= numbers(current) {
        return Ok(None);
    }
    let name = format!("Kaiku_{version}_x64-setup.exe");
    let file = release["assets"].as_array().and_then(|a| a.iter().find(|f| f["name"] == name.as_str())).ok_or("The newest release on GitHub has no setup file.")?;
    let url = file["browser_download_url"].as_str().filter(|u| u.starts_with(FILES)).ok_or("The update isn't in Kaiku's own releases.")?;
    let sha256 = file["digest"].as_str().and_then(|d| d.strip_prefix("sha256:")).filter(|d| d.len() == 64).ok_or("GitHub lists no checksum for the update.")?;
    Ok(Some(Update { version: version.into(), url: url.into(), sha256: sha256.into() }))
}

async fn get(url: &str, secs: u64) -> Result<Vec<u8>, String> {
    let text = |e: reqwest::Error| format!("Can't reach GitHub: {}", e.without_url());
    // GitHub refuses requests without a user agent.
    let r = HTTP.get(url).header("User-Agent", "Kaiku").timeout(Duration::from_secs(secs)).send().await.map_err(text)?;
    if r.status() == 404 {
        return Err("There's no release on GitHub yet.".into());
    }
    Ok(r.error_for_status().map_err(text)?.bytes().await.map_err(text)?.into())
}

pub async fn check() -> Result<Option<Update>, String> {
    let release = serde_json::from_slice(&get(LATEST, 20).await?).map_err(|_| "GitHub's answer makes no sense. Try again later.")?;
    pick(&release, env!("CARGO_PKG_VERSION"))
}

impl Update {
    /// Saves the setup file to `file`, only if it's exactly the one GitHub lists.
    pub async fn download(&self, file: &Path) -> Result<(), String> {
        let data = get(&self.url, 600).await?;
        let sum: String = Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect();
        if !sum.eq_ignore_ascii_case(&self.sha256) {
            return Err("The download doesn't match GitHub's checksum, so it wasn't installed.".into());
        }
        std::fs::write(file, data).map_err(|e| format!("Can't save the update: {e}"))
    }
}

/// Starts the setup file: a progress window only, then Kaiku opens again. It replaces kaiku.exe, so quit right after.
pub fn install(file: &Path) -> Result<(), String> {
    std::process::Command::new(file).args(["/P", "/UPDATE", "/R", "/ARGS"]).spawn().map(drop).map_err(|e| format!("Can't start the update: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn release(tag: &str, url: &str, digest: Value) -> Value {
        json!({"tag_name": tag, "assets": [{"name": "other.zip"}, {"name": format!("Kaiku_{}_x64-setup.exe", &tag[1..]), "browser_download_url": url, "digest": digest}]})
    }

    #[test]
    fn offers_only_newer_checked_files_from_our_releases() {
        let (url, sum) = (format!("{FILES}v0.10.1/Kaiku_0.10.1_x64-setup.exe"), json!(format!("sha256:{}", "a".repeat(64))));
        let r = release("v0.10.1", &url, sum.clone());
        assert_eq!(pick(&r, "0.9.0").unwrap().unwrap().version, "0.10.1"); // not compared as text
        assert_eq!(pick(&r, "0.10.1"), Ok(None));
        assert_eq!(pick(&r, "0.11.0"), Ok(None));
        assert!(pick(&release("v0.10.1", "https://example.com/Kaiku.exe", sum), "0.9.0").is_err());
        assert!(pick(&release("v0.10.1", &url, Value::Null), "0.9.0").is_err());
        assert!(pick(&json!({"tag_name": "v0.10.1", "assets": []}), "0.9.0").is_err());
        assert!(pick(&json!({"tag_name": "nightly"}), "0.9.0").is_err());
    }

    #[tokio::test]
    async fn keeps_only_files_that_match_the_checksum() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", l.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                let _ = s.read(&mut [0; 4096]).await;
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc").await;
            }
        });
        let file = std::env::temp_dir().join(format!("kaiku-update-{}", std::process::id()));
        let mut u = Update { version: "1.0.0".into(), url, sha256: "0".repeat(64) };
        assert!(u.download(&file).await.unwrap_err().contains("checksum"));
        assert!(!file.exists());
        u.sha256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into();
        u.download(&file).await.unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"abc");
        std::fs::remove_file(&file).unwrap();
    }
}
