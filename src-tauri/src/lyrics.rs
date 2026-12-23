//! Lyrics from LRCLIB, a free community database. Spotify's own lyrics have no public API.
use serde_json::{Value, json};
use std::time::Duration;

/// "Song (feat. X) - Remastered 2011" is listed as "Song".
fn plain_title(t: &str) -> &str {
    let end = [" - ", " (feat", " (with", " [feat"].iter().filter_map(|m| t.find(m)).min().unwrap_or(t.len());
    if end == 0 { t } else { &t[..end] }
}

/// The best search result: right length, timed if possible.
fn best(found: &Value, secs: f64) -> Option<&Value> {
    found.as_array()?.iter().filter(|l| (l["duration"].as_f64().unwrap_or(0.) - secs).abs() <= 3.).max_by_key(|l| (l["syncedLyrics"].is_string(), l["plainLyrics"].is_string()))
}

#[tauri::command]
pub async fn lyrics(title: String, artist: String, album: String, secs: f64) -> Result<Value, String> {
    let http = reqwest::Client::builder().user_agent("Kaiku").timeout(Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
    let ask = async |path: &str, query: &[(&str, &str)]| {
        let r = http.get(format!("https://lrclib.net/api/{path}")).query(query).send().await?;
        if r.status().as_u16() == 404 { Ok(Value::Null) } else { r.error_for_status()?.json::<Value>().await }
    };
    let failed = |e: reqwest::Error| format!("Can't load lyrics: {}", e.without_url());
    let length = secs.round().to_string();
    let exact = ask("get", &[("track_name", &title), ("artist_name", &artist), ("album_name", &album), ("duration", &length)]).await.map_err(failed)?;
    let found = if exact["syncedLyrics"].is_string() || exact["instrumental"] == true { Value::Null } else { ask("search", &[("track_name", plain_title(&title)), ("artist_name", &artist)]).await.map_err(failed)? };
    let l = best(&found, secs).filter(|l| l["syncedLyrics"].is_string() || exact.is_null()).unwrap_or(&exact);
    Ok(json!({"synced": l["syncedLyrics"], "plain": l["plainLyrics"], "instrumental": l["instrumental"]}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_right_version() {
        assert_eq!(plain_title("Tin Roof (feat. Oona) - Remastered"), "Tin Roof");
        assert_eq!(plain_title(" - "), " - ");
        let found = json!([{"duration": 200.0, "syncedLyrics": "long"}, {"duration": 181.0, "syncedLyrics": null, "plainLyrics": "p"}, {"duration": 179.0, "syncedLyrics": "right"}]);
        assert_eq!(best(&found, 180.).unwrap()["syncedLyrics"], "right");
        assert!(best(&found, 100.).is_none());
    }

    /// Asks the real service: cargo test -- --ignored --nocapture real_lyrics
    #[tokio::test]
    #[ignore]
    async fn real_lyrics() {
        // Titles as Spotify writes them.
        for (title, artist, album, secs) in [
            ("Blinding Lights", "The Weeknd", "After Hours", 200.04),
            ("Bohemian Rhapsody - Remastered 2011", "Queen", "A Night At The Opera (2011 Remaster)", 354.32),
            ("Mr. Brightside", "The Killers", "Hot Fuss", 222.97),
            ("Sandstorm", "Darude", "Before The Storm", 225.5),
            ("Get Lucky (feat. Pharrell Williams and Nile Rodgers)", "Daft Punk", "Random Access Memories", 369.6),
        ] {
            let l = lyrics(title.into(), artist.into(), album.into(), secs).await.unwrap();
            let timed = l["synced"].as_str().map_or(0, |s| s.lines().filter(|l| l.starts_with('[')).count());
            println!("{title}: {timed} timed lines, plain {}, instrumental {}", l["plain"].is_string(), l["instrumental"]);
            assert!(timed > 5 || l["instrumental"] == true, "{title}");
        }
    }
}
