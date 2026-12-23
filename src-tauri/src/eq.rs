//! Equalizer. Soloist plays straight to the system, so filtering is done by Equalizer APO (Windows, installed separately).
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const BANDS: [u32; 10] = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const INCLUDE: &str = "Include: kaiku.txt";

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Eq {
    pub on: bool,
    pub gains: [f32; 10],
}

/// Equalizer APO's config folder, if it is installed.
pub fn folder() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("reg")
            .args(["query", r"HKLM\SOFTWARE\EqualizerAPO", "/v", "ConfigPath", "/reg:64"])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        return Some(PathBuf::from(text.split("REG_SZ").nth(1)?.trim())).filter(|p| p.is_dir());
    }
    #[cfg(not(windows))]
    None
}

fn config(eq: &Eq) -> String {
    if !eq.on {
        return "# Written by Kaiku. Equalizer is off.\r\n".into();
    }
    let g = eq.gains.map(|g| if g.is_finite() { g.clamp(-12., 12.) } else { 0. });
    // Turn everything down by the largest boost, so boosted bands can't distort.
    let preamp = -g.iter().fold(0f32, |a, &b| a.max(b));
    let points: Vec<_> = BANDS.iter().zip(g).map(|(f, g)| format!("{f} {g:.1}")).collect();
    format!("# Written by Kaiku.\r\nPreamp: {preamp:.1} dB\r\nGraphicEQ: {}\r\n", points.join("; "))
}

/// Writes our own file and adds one Include line to config.txt. The user's other filters stay.
pub fn apply(dir: &Path, eq: &Eq) -> std::io::Result<()> {
    std::fs::write(dir.join("kaiku.txt"), config(eq))?;
    let main = dir.join("config.txt");
    let old = match std::fs::read(&main) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        r => r?,
    };
    if eq.on && !String::from_utf8_lossy(&old).lines().any(|l| l.trim() == INCLUDE) {
        use std::io::Write;
        std::fs::OpenOptions::new().create(true).append(true).open(main)?.write_all(format!("\r\n{INCLUDE}\r\n").as_bytes())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_user_config_and_never_boosts_past_full() {
        let d = std::env::temp_dir().join(format!("kaiku-eq-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("config.txt"), b"Preamp: -3 dB\r\n# caf\xe9").unwrap();
        let mut eq = Eq { on: true, gains: [6., 0., 0., 0., 0., 0., 0., 0., 0., 99.] };
        apply(&d, &eq).unwrap();
        apply(&d, &eq).unwrap();
        let main = std::fs::read(d.join("config.txt")).unwrap();
        assert!(main.starts_with(b"Preamp: -3 dB\r\n# caf\xe9\r\n"));
        assert_eq!(String::from_utf8_lossy(&main).matches(INCLUDE).count(), 1);
        let ours = std::fs::read_to_string(d.join("kaiku.txt")).unwrap();
        assert!(ours.contains("Preamp: -12.0 dB") && ours.contains("GraphicEQ: 32 6.0; 64 0.0;") && ours.contains("16000 12.0"));
        eq.on = false;
        apply(&d, &eq).unwrap();
        assert!(!std::fs::read_to_string(d.join("kaiku.txt")).unwrap().contains("GraphicEQ"));
    }
}
