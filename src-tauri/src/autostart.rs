//! Start with Windows, as a value in the user's own Run key. The uninstaller removes the one named "Kaiku".

/// Windows passes this, so Kaiku starts in the tray.
pub const FLAG: &str = "--hidden";

#[cfg(windows)]
mod imp {
    use windows::{Win32::System::Registry::*, core::{HSTRING, PCWSTR, Result, w}};

    const RUN: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Run");
    /// Where Task Manager notes what the user turned off there. An odd first byte means off.
    const OFF: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run");

    /// None where Kaiku can't do this.
    pub fn get(name: &str) -> Option<bool> {
        let name = HSTRING::from(name);
        let (mut note, mut size) = ([0u8; 12], 12u32);
        unsafe {
            let there = RegGetValueW(HKEY_CURRENT_USER, RUN, &name, RRF_RT_REG_SZ, None, None, None).is_ok();
            let noted = RegGetValueW(HKEY_CURRENT_USER, OFF, &name, RRF_RT_REG_BINARY, None, Some(note.as_mut_ptr().cast()), Some(&mut size)).is_ok();
            Some(there && !(noted && note[0] & 1 == 1))
        }
    }

    pub fn set(name: &str, on: bool) -> Result<()> {
        let name = HSTRING::from(name);
        unsafe {
            let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, OFF, &name);
            if on {
                let run = format!("\"{}\" {}\0", std::env::current_exe()?.display(), super::FLAG);
                let run: Vec<u16> = run.encode_utf16().collect();
                return RegSetKeyValueW(HKEY_CURRENT_USER, RUN, &name, REG_SZ.0, Some(run.as_ptr().cast()), run.len() as u32 * 2).ok();
            }
            let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, &name);
        }
        Ok(())
    }

    #[test]
    fn turns_on_and_off() {
        let name = "Kaiku test";
        set(name, true).unwrap();
        assert_eq!(get(name), Some(true));
        // As if turned off in Task Manager.
        unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, OFF, w!("Kaiku test"), REG_BINARY.0, Some([3u8; 12].as_ptr().cast()), 12).ok().unwrap() };
        assert_eq!(get(name), Some(false));
        set(name, true).unwrap();
        assert_eq!(get(name), Some(true));
        set(name, false).unwrap();
        assert_eq!(get(name), Some(false));
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn get(_: &str) -> Option<bool> {
        None
    }
    pub fn set(_: &str, _: bool) -> Result<(), &'static str> {
        Err("only for Windows")
    }
}
pub use imp::{get, set};
