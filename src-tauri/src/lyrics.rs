//! Lyrics from LRCLIB, a free community database. Spotify's own lyrics have no public API.
use serde_json::{Value, json};
use std::time::Duration;

/// "Song (feat. X) - Remastered 2011" is listed as "Song".
fn plain_title(t: &str) -> &str {
    let end = [" - ", " (feat", " (with", " [feat"].iter().filter_map(|m| t.find(m)).min().unwrap_or(t.len());
    if end == 0 { t } else { &t[..end] }
}

/// Letters and digits only, so spelling details don't matter.
fn bare(t: &str) -> String {
    t.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}
fn alike(a: &str, b: &str) -> bool {
    let (a, b) = (bare(a), bare(b));
    !a.is_empty() && !b.is_empty() && (a.contains(&b) || b.contains(&a))
}

struct Song<'a> {
    title: &'a str,
    artists: &'a [String],
    secs: f64,
}

/// How well a result fits, or None if it's another song. Timed lines are only right for the same recording.
fn fit(l: &Value, song: &Song) -> Option<u8> {
    let text = |k: &str| l[k].as_str().unwrap_or("");
    let near = (l["duration"].as_f64().unwrap_or(0.) - song.secs).abs() <= 3.;
    let title = alike(text("trackName"), plain_title(song.title));
    let artist = song.artists.iter().any(|a| alike(text("artistName"), a));
    match (title, artist, near) {
        (true, true, true) if !text("syncedLyrics").is_empty() => Some(4),
        (true, true, true) if l["instrumental"] == true => Some(3),
        (true, true, _) | (false, true, true) if !text("plainLyrics").is_empty() => Some(2),
        _ => None,
    }
}

#[tauri::command]
pub async fn lyrics(title: String, artists: Vec<String>, album: String, secs: f64) -> Result<Value, String> {
    let http = reqwest::Client::builder().user_agent("Kaiku").timeout(Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
    let ask = async |path: &str, query: &[(&str, &str)]| {
        let r = http.get(format!("https://lrclib.net/api/{path}")).query(query).send().await?;
        if r.status().as_u16() == 404 { Ok(Value::Null) } else { r.error_for_status()?.json::<Value>().await }
    };
    let song = Song { title: &title, artists: &artists, secs };
    let (name, length, first) = (plain_title(&title), secs.round().to_string(), artists.first().map_or("", |a| a));
    let words = format!("{name} {first}");
    // From exact to loose. Stops at the first timed match.
    let tries: [(&str, Vec<(&str, &str)>); 4] = [
        ("get", vec![("track_name", &title), ("artist_name", first), ("album_name", &album), ("duration", &length)]),
        ("search", vec![("track_name", name), ("artist_name", first)]),
        ("search", vec![("q", &words)]),
        ("search", vec![("track_name", name)]),
    ];
    let (mut best, mut failed) = ((0, Value::Null), None);
    for (path, query) in tries {
        match ask(path, &query).await {
            Ok(Value::Array(found)) => {
                for l in found {
                    if let Some(f) = fit(&l, &song).filter(|f| *f > best.0) {
                        best = (f, l);
                    }
                }
            }
            Ok(l) => {
                if let Some(f) = fit(&l, &song).filter(|f| *f > best.0) {
                    best = (f, l);
                }
            }
            Err(e) => failed = Some(format!("Can't load lyrics: {}", e.without_url())),
        }
        if best.0 >= 3 {
            break;
        }
    }
    match (best, failed) {
        ((0, _), Some(e)) => Err(e),
        ((f, l), _) => Ok(json!({"synced": if f == 4 { l["syncedLyrics"].clone() } else { Value::Null }, "plain": l["plainLyrics"], "instrumental": f == 3})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_right_version() {
        assert_eq!(plain_title("Tin Roof (feat. Oona) - Remastered"), "Tin Roof");
        assert_eq!(plain_title(" - "), " - ");
        let artists = ["Pine Static".to_string(), "Oona".to_string()];
        let song = Song { title: "Tin Roof (feat. Oona) - Remastered", artists: &artists, secs: 180. };
        let l = |t: &str, a: &str, d: f64, synced: Value| json!({"trackName": t, "artistName": a, "duration": d, "syncedLyrics": synced, "plainLyrics": "p", "instrumental": false});
        assert_eq!(fit(&l("Tin roof!", "PINE STATIC feat. Oona", 181., json!("[00:01.00]a")), &song), Some(4));
        // Another recording: right words, wrong times.
        assert_eq!(fit(&l("Tin Roof (Live)", "Pine Static", 240., json!("[00:01.00]a")), &song), Some(2));
        // Another title, but this artist and length: a translated title.
        assert_eq!(fit(&l("Peltikatto", "Oona", 180., Value::Null), &song), Some(2));
        assert_eq!(fit(&l("Tin Roof", "Someone Else", 180., json!("[00:01.00]a")), &song), None);
        assert_eq!(fit(&Value::Null, &song), None);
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
            ("Beibi", "Haloo Helsinki!", "Maailman toisella puolen", 250.0),
            ("Ikuinen vappu", "JVG", "247365", 189.6),
            ("Sandstorm", "Darude", "Before The Storm", 225.5),
            ("Get Lucky (feat. Pharrell Williams and Nile Rodgers)", "Daft Punk", "Random Access Memories", 369.6),
        ] {
            let l = lyrics(title.into(), vec![artist.into()], album.into(), secs).await.unwrap();
            let timed = l["synced"].as_str().map_or(0, |s| s.lines().filter(|l| l.starts_with('[')).count());
            println!("{title}: {timed} timed lines, plain {}, instrumental {}", l["plain"].is_string(), l["instrumental"]);
            assert!(timed > 5 || l["instrumental"] == true, "{title}");
        }
    }
}
