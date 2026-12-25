//! Kaiku's window, empty but for the logo, from the first moment. The real one needs Windows' browser engine:
//! half a second to load, and several after a restart.
#![cfg_attr(not(windows), allow(dead_code))]
use serde_json::Value;

/// Left, top, width and height the window had last time, from the window-state plugin's file, and whether it was maximized.
fn last(file: &[u8]) -> Option<([i32; 4], bool)> {
    let v: Value = serde_json::from_slice(file).ok()?;
    let w = &v["main"];
    let max = w["maximized"] == true;
    let mut at = [0; 4];
    for (n, key) in at.iter_mut().zip(if max { ["prev_x", "prev_y", "width", "height"] } else { ["x", "y", "width", "height"] }) {
        *n = w[key].as_i64()?.try_into().ok()?;
    }
    (at[2] > 0 && at[3] > 0).then_some((at, max))
}

#[cfg(windows)]
pub use imp::{end, start};

#[cfg(windows)]
mod imp {
    use super::last;
    use std::{ffi::c_void, sync::atomic::{AtomicBool, Ordering}, time::Duration};
    use windows::{
        Win32::{
            Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM},
            Graphics::{
                Dwm::{DWMWA_TRANSITIONS_FORCEDISABLED, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND, DWMWINDOWATTRIBUTE, DwmSetWindowAttribute},
                Gdi::{BeginPaint, CreateSolidBrush, EndPaint, GetMonitorInfoW, MONITOR_DEFAULTTONULL, MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MonitorFromRect, PAINTSTRUCT},
            },
            System::LibraryLoader::GetModuleHandleW,
            UI::{HiDpi::{GetDpiForSystem, GetDpiForWindow, GetSystemMetricsForDpi}, WindowsAndMessaging::*},
        },
        core::{PCWSTR, w},
    };

    static OPEN: AtomicBool = AtomicBool::new(false);
    const ICON: PCWSTR = PCWSTR(32512 as _); // the number tauri-build gives it

    unsafe extern "system" fn answer(win: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        unsafe {
            match msg {
                WM_PAINT => {
                    let (mut p, mut r) = (PAINTSTRUCT::default(), RECT::default());
                    let dc = BeginPaint(win, &mut p);
                    // Sizes the icon file has. Windows scales others badly.
                    let size = match GetDpiForWindow(win) { ..120 => 96, 120..168 => 144, _ => 192 };
                    let _ = GetClientRect(win, &mut r);
                    if let Ok(icon) = GetModuleHandleW(None).and_then(|m| LoadImageW(Some(m.into()), ICON, IMAGE_ICON, size, size, LR_SHARED)) {
                        let _ = DrawIconEx(dc, (r.right - size) / 2, (r.bottom - size) / 2, HICON(icon.0), size, size, 0, None, DI_NORMAL);
                    }
                    let _ = EndPaint(win, &p);
                }
                WM_TIMER if !OPEN.load(Ordering::Relaxed) => drop(DestroyWindow(win)),
                WM_DESTROY => PostQuitMessage(0),
                _ => return DefWindowProcW(win, msg, w, l),
            }
            LRESULT(0)
        }
    }

    fn set(win: HWND, what: DWMWINDOWATTRIBUTE, to: i32) {
        let _ = unsafe { DwmSetWindowAttribute(win, what, (&raw const to).cast::<c_void>(), 4) }; // Windows 10 knows no round corners
    }

    /// Where the real window is about to open: at its last place if that screen is still there, else around the middle.
    fn place(state: Option<([i32; 4], bool)>) -> RECT {
        unsafe {
            let dpi = GetDpiForSystem();
            let at = state.map(|([x, y, w, h], _)| RECT { left: x, top: y, right: x + w, bottom: y + h });
            let there = at.map(|r| MonitorFromRect(&r, MONITOR_DEFAULTTONULL)).filter(|m| !m.is_invalid());
            let mut m = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            let _ = GetMonitorInfoW(there.unwrap_or_else(|| MonitorFromRect(&RECT::default(), MONITOR_DEFAULTTOPRIMARY)), &mut m);
            let s = m.rcWork;
            if state.is_some_and(|s| s.1) {
                return s;
            }
            // The size in tauri.conf.json, in the middle. A remembered size keeps that corner.
            let (w, h) = ((1280 * dpi as i32 / 96).min(s.right - s.left), (820 * dpi as i32 / 96).min(s.bottom - s.top));
            let (left, top) = (s.left + (s.right - s.left - w) / 2, s.top + (s.bottom - s.top - h) / 2);
            let r = match (at, there) {
                (Some(r), Some(_)) => r,
                (Some(r), None) => RECT { left, top, right: left + r.right - r.left, bottom: top + r.bottom - r.top },
                _ => RECT { left, top, right: left + w, bottom: top + h },
            };
            // The real one has an invisible border to drag it by.
            let edge = GetSystemMetricsForDpi(SM_CXFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
            RECT { left: r.left + edge, right: r.right + edge, ..r }
        }
    }

    pub fn start(state: Option<Vec<u8>>, [r, g, b]: [u8; 3]) {
        let state = state.and_then(|f| last(&f));
        OPEN.store(true, Ordering::Relaxed);
        // On its own thread: the main one is busy until the engine is there.
        std::thread::spawn(move || unsafe {
            let (at, me) = (place(state), GetModuleHandleW(None).unwrap_or_default());
            let kind = WNDCLASSW {
                lpfnWndProc: Some(answer),
                hInstance: me.into(),
                hIcon: LoadIconW(Some(me.into()), ICON).unwrap_or_default(),
                hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
                hbrBackground: CreateSolidBrush(COLORREF(u32::from_le_bytes([r, g, b, 0]))),
                lpszClassName: w!("KaikuStart"),
                ..Default::default()
            };
            RegisterClassW(&kind);
            let Ok(win) = CreateWindowExW(WINDOW_EX_STYLE(0), kind.lpszClassName, w!("Kaiku"), WS_POPUP, at.left, at.top, at.right - at.left, at.bottom - at.top, None, None, Some(me.into()), None) else { return };
            if !state.is_some_and(|s| s.1) {
                set(win, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND.0);
            }
            let _ = ShowWindow(win, SW_SHOW);
            SetTimer(Some(win), 1, 30, None);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                DispatchMessageW(&msg);
            }
        });
    }

    /// Call right before the real window shows. It takes over without Windows' opening animation, because Kaiku already looks open.
    pub fn end(real: isize) {
        if OPEN.load(Ordering::Relaxed) {
            set(HWND(real as _), DWMWA_TRANSITIONS_FORCEDISABLED, 1);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(250));
                OPEN.store(false, Ordering::Relaxed);
                set(HWND(real as _), DWMWA_TRANSITIONS_FORCEDISABLED, 0);
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::last;

    #[test]
    fn opens_where_it_was() {
        let file = |max| format!(r#"{{"main":{{"width":1280,"height":820,"x":-8,"y":-8,"prev_x":-300,"prev_y":40,"maximized":{max},"visible":true}}}}"#);
        assert_eq!(last(file(false).as_bytes()), Some(([-8, -8, 1280, 820], false)));
        assert_eq!(last(file(true).as_bytes()), Some(([-300, 40, 1280, 820], true)));
        assert!([r#"{}"#, "", r#"{"main":{"width":0,"height":0,"x":1,"y":1}}"#, r#"{"main":{"width":99999999999,"height":5,"x":1,"y":1}}"#].iter().all(|f| last(f.as_bytes()).is_none()));
    }
}
