//! Previous, play and next under the preview Windows shows when you point at Kaiku on the taskbar.
#![cfg_attr(not(windows), allow(dead_code))]

const SIZE: usize = 32;

/// Whether a point of a 24 by 24 drawing is inside the symbol.
fn inside(symbol: usize, x: f32, y: f32) -> bool {
    let triangle = |left: f32, right: f32| x >= left && (y - 12.).abs() <= 7. * (right - x) / (right - left);
    match symbol {
        0 => inside(3, 24. - x, y),
        1 => triangle(8., 19.),
        2 => (5. ..=19.).contains(&y) && ((7. ..=10.).contains(&x) || (14. ..=17.).contains(&x)),
        _ => triangle(5., 15.) || (5. ..=19.).contains(&y) && (17. ..=19.5).contains(&x),
    }
}

/// 0 previous, 1 play, 2 pause, 3 next. One shade with smooth edges, as BGRA.
fn draw(symbol: usize, shade: u8) -> Vec<u8> {
    let at = |i: usize, sub: usize| (i as f32 + (sub as f32 + 0.5) / 4.) * 24. / SIZE as f32;
    (0..SIZE * SIZE)
        .flat_map(|i| {
            let hits = (0..16).filter(|s| inside(symbol, at(i % SIZE, s % 4), at(i / SIZE, s / 4))).count();
            [shade, shade, shade, (hits * 255 / 16) as u8]
        })
        .collect()
}

#[cfg(windows)]
pub use live::{attach, set_playing};

#[cfg(windows)]
mod live {
    use super::*;
    use std::sync::{LazyLock, OnceLock, atomic::{AtomicBool, Ordering}};
    use windows::{
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WPARAM},
            System::{Com::{CLSCTX_ALL, CoCreateInstance}, Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW}},
            UI::{
                Shell::{DefSubclassProc, ITaskbarList3, SetWindowSubclass, THB_FLAGS, THB_ICON, THB_TOOLTIP, THBF_ENABLED, THBN_CLICKED, THUMBBUTTON, TaskbarList},
                WindowsAndMessaging::{CreateIcon, HICON, RegisterWindowMessageW, WM_COMMAND},
            },
        },
        core::w,
    };

    /// The same names the keyboard's media keys send.
    const KEYS: [&str; 3] = ["MediaTrackPrevious", "MediaPlayPause", "MediaTrackNext"];
    const FIRST: u32 = 0x4b00;
    static PLAYING: AtomicBool = AtomicBool::new(false);
    static PRESS: OnceLock<Box<dyn Fn(&'static str) + Send + Sync>> = OnceLock::new();
    /// Windows sends this when the taskbar button appears: after start, after the tray, after Explorer restarts.
    static APPEARED: LazyLock<u32> = LazyLock::new(|| unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) });
    static ICONS: LazyLock<[isize; 4]> = LazyLock::new(|| {
        let (mut light, mut size) = (0u32, 4u32);
        unsafe {
            let _ = RegGetValueW(HKEY_CURRENT_USER, w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"), w!("SystemUsesLightTheme"), RRF_RT_REG_DWORD, None, Some((&raw mut light).cast()), Some(&mut size));
        }
        std::array::from_fn(|i| unsafe { CreateIcon(None, SIZE as i32, SIZE as i32, 1, 32, [0u8; SIZE * SIZE / 8].as_ptr(), draw(i, if light == 1 { 30 } else { 255 }).as_ptr()).map_or(0, |i| i.0 as isize) })
    });

    fn buttons() -> [THUMBBUTTON; 3] {
        let playing = PLAYING.load(Ordering::Relaxed);
        let looks = [(0, "Previous"), if playing { (2, "Pause") } else { (1, "Play") }, (3, "Next")];
        std::array::from_fn(|i| {
            let mut b = THUMBBUTTON { dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS, iId: FIRST + i as u32, hIcon: HICON(ICONS[looks[i].0] as _), dwFlags: THBF_ENABLED, ..Default::default() };
            for (to, c) in b.szTip.iter_mut().zip(looks[i].1.encode_utf16()) {
                *to = c;
            }
            b
        })
    }

    fn taskbar() -> windows::core::Result<ITaskbarList3> {
        unsafe {
            let t: ITaskbarList3 = CoCreateInstance(&TaskbarList, None, CLSCTX_ALL)?;
            t.HrInit()?;
            Ok(t)
        }
    }

    unsafe extern "system" fn listen(win: HWND, msg: u32, w: WPARAM, l: LPARAM, _: usize, _: usize) -> LRESULT {
        if msg == *APPEARED {
            if let Err(e) = taskbar().and_then(|t| unsafe { t.ThumbBarAddButtons(win, &buttons()) }) {
                eprintln!("taskbar buttons: {e}");
            }
        } else if msg == WM_COMMAND
            && (w.0 >> 16) as u32 & 0xffff == THBN_CLICKED
            && let Some(key) = (w.0 as u32 & 0xffff).checked_sub(FIRST).and_then(|i| KEYS.get(i as usize))
        {
            if let Some(press) = PRESS.get() {
                press(key);
            }
            return LRESULT(0);
        }
        unsafe { DefSubclassProc(win, msg, w, l) }
    }

    /// Call on the window's own thread, before it's first shown.
    pub fn attach(win: isize, press: impl Fn(&'static str) + Send + Sync + 'static) {
        let _ = PRESS.set(Box::new(press));
        LazyLock::force(&APPEARED);
        let _ = unsafe { SetWindowSubclass(HWND(win as _), Some(listen), 1, 0) };
    }

    pub fn set_playing(win: isize, on: bool) {
        PLAYING.store(on, Ordering::Relaxed);
        // Fails while there's no taskbar button. It gets the right picture when it appears.
        let _ = taskbar().and_then(|t| unsafe { t.ThumbBarUpdateButtons(HWND(win as _), &buttons()) });
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::sync::Mutex;
        use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, SendMessageW, WINDOW_EX_STYLE, WS_OVERLAPPEDWINDOW};

        #[test]
        fn clicks_become_media_keys() {
            static GOT: Mutex<Vec<&str>> = Mutex::new(vec![]);
            let win = unsafe { CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("t"), WS_OVERLAPPEDWINDOW, 0, 0, 9, 9, None, None, None, None).unwrap() };
            attach(win.0 as isize, |k| GOT.lock().unwrap().push(k));
            for (id, code) in [(FIRST, THBN_CLICKED), (FIRST + 1, THBN_CLICKED), (FIRST + 2, THBN_CLICKED), (FIRST + 3, THBN_CLICKED), (5, THBN_CLICKED), (FIRST, 0)] {
                unsafe { SendMessageW(win, WM_COMMAND, Some(WPARAM((code << 16 | id) as usize)), None) };
            }
            assert_eq!(*GOT.lock().unwrap(), KEYS);
            assert!(ICONS.iter().all(|i| *i != 0));
            let tip = |b: &THUMBBUTTON| String::from_utf16_lossy(&{ b.szTip }).trim_end_matches('\0').to_string();
            assert_eq!(tip(&buttons()[1]), "Play");
            set_playing(win.0 as isize, true);
            assert_eq!(tip(&buttons()[1]), "Pause");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn symbols_look_right() {
        let alpha = |s, x: usize, y: usize| draw(s, 255)[(y * SIZE + x) * 4 + 3];
        let (left, middle, right) = (8, 16, 24);
        // Play is solid in the middle, pause has a gap there. Next has its bar on the right, previous on the left.
        assert!(alpha(1, middle, 16) == 255 && alpha(2, middle, 16) == 0 && alpha(2, 11, 16) == 255);
        assert!(alpha(3, right, 8) > 200 && alpha(3, left, 22) > 200 && alpha(0, SIZE - 1 - right, 8) > 200);
        assert!((0..4).all(|s| alpha(s, 0, 0) == 0));
    }
}
