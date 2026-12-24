//! Whether another app, most likely a game, fills a screen. Windows is only asked; nothing touches the game, so anti-cheat has nothing to mind.

#[cfg(windows)]
mod imp {
    use windows::Win32::{
        Foundation::HWND,
        Graphics::Gdi::{HMONITOR, MONITOR_DEFAULTTONEAREST, MonitorFromWindow},
        UI::{
            Shell::{QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState},
            WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
        },
    };

    /// The screen it fills. Not for Kaiku's own full screen.
    fn screen() -> Option<HMONITOR> {
        unsafe {
            if ![QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN].contains(&SHQueryUserNotificationState().ok()?) {
                return None;
            }
            let (front, mut owner) = (GetForegroundWindow(), 0);
            GetWindowThreadProcessId(front, Some(&mut owner));
            (owner != 0 && owner != std::process::id()).then(|| MonitorFromWindow(front, MONITOR_DEFAULTTONEAREST))
        }
    }

    pub fn running(w: &tauri::WebviewWindow) -> Option<bool> {
        let game = screen()?;
        let ours = w.hwnd().ok()?.0;
        Some(unsafe { MonitorFromWindow(HWND(ours), MONITOR_DEFAULTTONEAREST) } == game)
    }

    #[test]
    fn sees_a_full_screen_app() {
        use std::{process::Command, thread::sleep, time::Duration};
        let until = |there: bool| (0..60).any(|_| screen().is_some() == there || { sleep(Duration::from_millis(500)); false });
        assert!(until(false));
        let form = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form -Property @{ FormBorderStyle = 'None'; WindowState = 'Maximized'; TopMost = $true }; $f.Add_Shown({ $f.Activate() }); [void]$f.ShowDialog()";
        let mut app = Command::new("powershell").args(["-NoProfile", "-Command", form]).spawn().unwrap();
        let seen = until(true);
        app.kill().unwrap();
        assert!(seen);
        assert!(until(false));
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn running(_: &tauri::WebviewWindow) -> Option<bool> {
        None
    }
}
/// None without a game, else whether it covers the screen `w` is on.
pub use imp::running;
