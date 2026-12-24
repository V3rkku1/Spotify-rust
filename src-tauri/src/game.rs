//! Whether another app, most likely a game, fills a screen. Windows is only asked; nothing touches the game, so anti-cheat has nothing to mind.

#[cfg(windows)]
mod imp {
    use windows::Win32::{
        Foundation::{HWND, RECT},
        Graphics::Gdi::{GetMonitorInfoW, HMONITOR, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow},
        UI::WindowsAndMessaging::{GWL_STYLE, GetForegroundWindow, GetShellWindow, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsZoomed, WS_CAPTION},
    };

    /// The screen it fills. Not for Kaiku's own full screen, or the desktop.
    /// SHQueryUserNotificationState can't tell: during "do not disturb", which games turn on, it says only that.
    fn screen() -> Option<HMONITOR> {
        let owner = |w| {
            let mut id = 0;
            unsafe { GetWindowThreadProcessId(w, Some(&mut id)) };
            id
        };
        unsafe {
            let front = GetForegroundWindow();
            if [0, std::process::id(), owner(GetShellWindow())].contains(&owner(front)) {
                return None;
            }
            // A maximized window covers a screen without a taskbar too, but has a title bar.
            if IsZoomed(front).as_bool() && GetWindowLongW(front, GWL_STYLE) as u32 & WS_CAPTION.0 == WS_CAPTION.0 {
                return None;
            }
            let on = MonitorFromWindow(front, MONITOR_DEFAULTTONEAREST);
            let (mut w, mut m) = (RECT::default(), MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() });
            GetWindowRect(front, &mut w).ok()?;
            GetMonitorInfoW(on, &mut m).ok().ok()?;
            let m = m.rcMonitor;
            (w.left <= m.left && w.top <= m.top && w.right >= m.right && w.bottom >= m.bottom).then_some(on)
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
        // Over the whole screen, and with a title bar as any maximized window.
        for (border, full) in [("None", true), ("Sizable", false)] {
            assert!(until(false));
            let form = format!("Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form -Property @{{ FormBorderStyle = '{border}'; WindowState = 'Maximized'; TopMost = $true }}; $f.Add_Shown({{ $f.Activate() }}); [void]$f.ShowDialog()");
            let mut app = Command::new("powershell").args(["-NoProfile", "-Command", &form]).spawn().unwrap();
            let seen = if full { until(true) } else { sleep(Duration::from_secs(8)); screen().is_some() };
            app.kill().unwrap();
            assert_eq!(seen, full, "{border}");
        }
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
