//! The user's own Spotify shortcuts open Kaiku. Only the shortcut files change, and the originals are kept to put back.

/// The uninstaller passes this, so no shortcut is left pointing at a file that's gone.
pub const FLAG: &str = "--give-back";

#[cfg(windows)]
mod imp {
    use std::{fs, path::{Path, PathBuf}};
    use windows::{
        Win32::{System::Com::*, UI::Shell::*},
        core::{HSTRING, Interface, Result},
    };

    /// Every place, with the name its original is kept under. Shortcuts for all users would need an administrator.
    fn places() -> Vec<(&'static str, PathBuf)> {
        let mut all = vec![];
        // Asked for, because OneDrive may have moved the desktop.
        if let Ok(p) = unsafe { SHGetKnownFolderPath(&FOLDERID_Desktop, KF_FLAG_DEFAULT, None) } {
            all.extend(unsafe { p.to_string() }.map(|d| ("desktop", PathBuf::from(d))));
            unsafe { CoTaskMemFree(Some(p.0.cast())) };
        }
        if let Some(d) = std::env::var_os("APPDATA").map(PathBuf::from) {
            all.push(("start", d.join(r"Microsoft\Windows\Start Menu\Programs")));
            all.push(("taskbar", d.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")));
        }
        all.into_iter().map(|(name, d)| (name, d.join("Spotify.lnk"))).collect()
    }
    fn kept() -> PathBuf {
        PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join("app.kaiku.player").join("shortcuts")
    }

    fn open(lnk: &Path) -> Result<(IShellLinkW, PathBuf)> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED); // fails where it's already done, which is fine
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            link.cast::<IPersistFile>()?.Load(&HSTRING::from(lnk), STGM_READWRITE)?;
            let mut path = [0u16; 1024];
            link.GetPath(&mut path, std::ptr::null_mut(), 0)?;
            let end = path.iter().position(|c| *c == 0).unwrap_or(path.len());
            Ok((link, PathBuf::from(String::from_utf16_lossy(&path[..end]))))
        }
    }
    fn is(path: &Path, name: &Path) -> bool {
        path.file_name().zip(name.file_name()).is_some_and(|(a, b)| a.eq_ignore_ascii_case(b))
    }

    /// How many shortcuts open `exe` afterwards. Leaves alone what doesn't start Spotify.
    fn swap(places: &[(&str, PathBuf)], kept: &Path, exe: &Path) -> Result<usize> {
        let mut done = 0;
        for (name, lnk) in places.iter().filter(|(_, l)| l.exists()) {
            let (link, target) = open(lnk)?;
            if is(&target, Path::new("Spotify.exe")) {
                fs::create_dir_all(kept)?;
                fs::copy(lnk, kept.join(name))?;
                unsafe {
                    link.SetIconLocation(&HSTRING::from(target.as_path()), 0)?;
                    link.SetPath(&HSTRING::from(exe))?;
                    link.SetArguments(&HSTRING::new())?;
                    link.SetWorkingDirectory(&HSTRING::from(exe.parent().unwrap_or(exe)))?;
                    link.cast::<IPersistFile>()?.Save(&HSTRING::from(lnk.as_path()), true)?;
                }
            } else if !is(&target, exe) {
                continue;
            }
            done += 1;
        }
        Ok(done)
    }
    /// Shortcuts the user removed or changed since stay as they are.
    fn back(places: &[(&str, PathBuf)], kept: &Path, exe: &Path) -> Result<()> {
        for (name, lnk) in places {
            let old = kept.join(name);
            if !old.exists() {
                continue;
            }
            if lnk.exists() && is(&open(lnk)?.1, exe) {
                fs::copy(&old, lnk)?;
            }
            fs::remove_file(old)?;
        }
        Ok(())
    }

    pub fn set(on: bool) -> std::result::Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let done = if on { swap(&places(), &kept(), &exe) } else { back(&places(), &kept(), &exe).map(|()| 1) };
        match done {
            Ok(0) => Err("No Spotify shortcut found. Spotify from the Microsoft Store can't be replaced.".into()),
            Ok(_) => Ok(()),
            Err(e) => Err(format!("Can't change the Spotify shortcut: {e}")),
        }
    }

    #[test]
    fn swaps_only_spotify_and_gives_it_back() {
        let dir = std::env::temp_dir().join(format!("kaiku-shortcuts-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let (spotify, other, kaiku) = (dir.join("Spotify.exe"), dir.join("other.exe"), dir.join("kaiku.exe"));
        let make = |lnk: &Path, to: &Path| unsafe {
            fs::write(to, "").unwrap();
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.SetPath(&HSTRING::from(to)).unwrap();
            link.SetArguments(&HSTRING::from("--mine")).unwrap();
            link.cast::<IPersistFile>().unwrap().Save(&HSTRING::from(lnk), true).unwrap();
        };
        let places = [("a", dir.join("a.lnk")), ("b", dir.join("b.lnk")), ("none", dir.join("none.lnk"))];
        make(&places[0].1, &spotify);
        make(&places[1].1, &other);
        fs::write(&kaiku, "").unwrap();
        let (before, kept) = (fs::read(&places[0].1).unwrap(), dir.join("kept"));
        assert_eq!(swap(&places, &kept, &kaiku).unwrap(), 1);
        assert_eq!(swap(&places, &kept, &kaiku).unwrap(), 1); // every start does it again
        assert!(is(&open(&places[0].1).unwrap().1, &kaiku));
        assert!(is(&open(&places[1].1).unwrap().1, &other));
        back(&places, &kept, &kaiku).unwrap();
        assert_eq!(fs::read(&places[0].1).unwrap(), before);
        // One the user made anew is theirs.
        swap(&places, &kept, &kaiku).unwrap();
        make(&places[0].1, &other);
        back(&places, &kept, &kaiku).unwrap();
        assert!(is(&open(&places[0].1).unwrap().1, &other));
        fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn set(_: bool) -> Result<(), String> {
        Err("Only for Windows.".into())
    }
}
pub use imp::set;
