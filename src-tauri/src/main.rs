#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod autostart;
mod eq;
mod game;
mod lyrics;
mod media;
mod soloist;
mod spotify;
mod stand_in;
mod taskbar;
mod update;

use serde_json::{Value, json};
use soloist::{Settings, Soloist};
use spotify::{ApiError, Spotify, write_private};
use std::{path::PathBuf, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, State, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

struct Config {
    file: PathBuf,
    now: Mutex<Settings>,
}

impl Config {
    fn get(&self) -> Settings {
        self.now.lock().unwrap().clone()
    }
    /// Changes and saves under one lock, so two changes at once can't undo each other.
    fn change(&self, f: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
        let mut now = self.now.lock().unwrap();
        let mut s = now.clone();
        f(&mut s);
        write_private(&self.file, &serde_json::to_vec(&s).unwrap()).map_err(|e| format!("Can't save settings: {e}"))?;
        *now = s.clone();
        Ok(s)
    }
}

#[tauri::command]
async fn status(sp: State<'_, Spotify>, p: State<'_, Soloist>, cfg: State<'_, Config>) -> Result<Value, ()> {
    let (client_id, logged_in) = sp.status();
    let s = cfg.get();
    Ok(json!({"version": env!("CARGO_PKG_VERSION"), "client_id": client_id, "logged_in": logged_in, "soloist": s.exe(), "key": s.key, "normalization": s.normalization, "exclusive": s.exclusive, "volume": s.volume, "tray": s.tray, "autostart": autostart::get("Kaiku"), "stand_in": cfg!(windows).then_some(s.stand_in), "game": cfg!(windows).then_some(s.game), "eq": p.eq.get(), "fade": s.fade, "eq_ready": cfg!(windows), "os": std::env::consts::OS}))
}

#[tauri::command]
async fn login(app: AppHandle, sp: State<'_, Spotify>, client_id: String) -> Result<(), ApiError> {
    sp.login(client_id.trim(), |url| app.opener().open_url(url, None::<&str>).map_err(|e| format!("Can't open a browser: {e}"))).await
}

#[tauri::command]
async fn logout(sp: State<'_, Spotify>) -> Result<(), ApiError> {
    sp.logout().await
}

#[tauri::command]
async fn api(sp: State<'_, Spotify>, method: String, path: String, body: Option<Value>, jpeg: Option<String>) -> Result<Value, ApiError> {
    sp.request(&method, &path, body, jpeg).await
}

/// Downloads Soloist when it's missing, old or `fresh` is asked for. A failed renewal keeps the old one.
async fn ready(p: &Soloist, cfg: &Config, fresh: bool) -> Result<Settings, String> {
    let s = cfg.get();
    let missing = s.exe().is_none();
    if !(missing || fresh || s.stale()) {
        return Ok(s);
    }
    match p.download().await {
        Ok(exe) => cfg.change(|s| (s.soloist, s.fetched) = (Some(exe), soloist::now())),
        Err(e) if missing || fresh => Err(e),
        Err(_) => Ok(s),
    }
}

#[tauri::command]
async fn player_start(p: State<'_, Soloist>, cfg: State<'_, Config>, fresh: bool) -> Result<(), String> {
    // At launch it's already on its way.
    if p.catch_up() && !fresh {
        return Ok(());
    }
    p.start(&ready(&p, &cfg, fresh).await?).await
}

#[tauri::command]
async fn player_send(p: State<'_, Soloist>, cmd: Value) -> Result<(), String> {
    p.send(cmd).await
}

/// First setup in one go: download, save the key, start.
#[tauri::command]
async fn player_key(p: State<'_, Soloist>, cfg: State<'_, Config>, key: String) -> Result<(), String> {
    soloist::check_key(&key)?;
    let s = ready(&p, &cfg, false).await?;
    p.save_key(&s.exe().ok_or("The player is missing. Try again.")?, &key).await?;
    p.start(&cfg.change(|s| s.key = true)?).await
}

#[tauri::command]
async fn player_options(p: State<'_, Soloist>, cfg: State<'_, Config>, normalization: String, exclusive: bool) -> Result<(), String> {
    if !["auto", "off", "quiet", "normal", "loud"].contains(&normalization.as_str()) {
        return Err("Unknown volume level.".into());
    }
    let s = cfg.change(|s| (s.normalization, s.exclusive) = (normalization, exclusive))?;
    // Not set up yet: it's used at the first start.
    if s.key { p.start(&s).await } else { Ok(()) }
}

#[tauri::command]
fn set_autostart(on: bool) -> Result<(), String> {
    autostart::set("Kaiku", on).map_err(|e| format!("Can't change it in Windows: {e}"))
}

#[tauri::command]
fn set_tray(cfg: State<'_, Config>, on: bool) -> Result<(), String> {
    cfg.change(|s| s.tray = on).map(drop)
}

#[tauri::command]
fn set_game(cfg: State<'_, Config>, on: bool) -> Result<(), String> {
    cfg.change(|s| s.game = on).map(drop)
}

#[tauri::command]
fn set_stand_in(cfg: State<'_, Config>, on: bool) -> Result<(), String> {
    stand_in::set(on)?;
    cfg.change(|s| s.stand_in = on).map(drop)
}

/// Only remembers it for the next start; Soloist is told by a command.
#[tauri::command]
fn save_volume(cfg: State<'_, Config>, volume: u8) -> Result<(), String> {
    cfg.change(|s| s.volume = Some(volume.min(100))).map(drop)
}

#[tauri::command]
fn eq_levels(p: State<'_, Soloist>) -> [f32; 10] {
    p.eq.levels()
}

/// Heard at once; `save` when the slider is let go.
#[tauri::command(async)]
fn set_eq(p: State<'_, Soloist>, cfg: State<'_, Config>, eq: eq::Eq, save: bool) -> Result<(), String> {
    p.eq.set(eq);
    if save { cfg.change(|s| s.eq = p.eq.get()).map(drop) } else { Ok(()) }
}

#[tauri::command]
fn set_fade(p: State<'_, Soloist>, cfg: State<'_, Config>, secs: u8) -> Result<(), String> {
    p.eq.set_fade(secs);
    cfg.change(|s| s.fade = secs.min(12)).map(drop)
}

/// The window stays hidden until the page is drawn, or it opens as a white box.
#[tauri::command]
fn ready_to_show(app: AppHandle) {
    if quiet() { awake(&app, false) } else { show(&app) }
}

/// Puts a shared theme in the Downloads folder, under a name that isn't taken.
#[tauri::command(async)]
fn save_theme(app: AppHandle, name: String, data: String) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    save_new(&dir, &name, data.as_bytes()).map_err(|e| format!("Can't save the theme: {e}"))
}

fn save_new(dir: &std::path::Path, name: &str, data: &[u8]) -> std::io::Result<String> {
    let safe: String = name.chars().filter(|c| c.is_alphanumeric() || " -_".contains(*c)).take(40).collect();
    let safe = Some(safe.trim()).filter(|s| !s.is_empty()).unwrap_or("theme");
    // "Kaiku" in front also keeps clear of names Windows reserves, such as CON.
    for n in 1..1000 {
        let file = dir.join(if n == 1 { format!("Kaiku {safe}.kaikutheme") } else { format!("Kaiku {safe} {n}.kaikutheme") });
        match std::fs::File::create_new(&file) {
            Ok(mut f) => return std::io::Write::write_all(&mut f, data).map(|_| file.display().to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(std::io::ErrorKind::AlreadyExists.into())
}

fn client_id(text: &str) -> Option<String> {
    let t = text.trim();
    (t.len() == 32 && t.bytes().all(|b| b.is_ascii_hexdigit())).then(|| t.to_string())
}

/// The copied text, only if it looks like a Client ID. Setup asks for it after opening Spotify's page.
#[tauri::command]
fn copied_id() -> Option<String> {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::{Foundation::HGLOBAL, System::{DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard}, Memory::{GlobalLock, GlobalSize, GlobalUnlock}}};
        const CF_UNICODETEXT: u32 = 13;
        OpenClipboard(None).ok()?;
        let text = GetClipboardData(CF_UNICODETEXT).ok().and_then(|h| {
            let h = HGLOBAL(h.0);
            let p = GlobalLock(h) as *const u16;
            if p.is_null() {
                return None;
            }
            // A Client ID is 32 characters: never copy more than a little.
            let all = std::slice::from_raw_parts(p, (GlobalSize(h) / 2).min(64));
            let text = String::from_utf16_lossy(all.split(|c| *c == 0).next().unwrap_or(&[]));
            let _ = GlobalUnlock(h);
            Some(text)
        });
        let _ = CloseClipboard();
        client_id(&text?)
    }
    #[cfg(not(windows))]
    client_id("")
}

/// Play or pause on the taskbar preview.
#[tauri::command]
fn taskbar_playing(win: WebviewWindow, on: bool) {
    #[cfg(windows)]
    if let Ok(h) = win.hwnd() {
        taskbar::set_playing(h.0 as isize, on);
    }
    #[cfg(not(windows))]
    let _ = (win, on);
}

/// The song for Windows' media controls.
#[tauri::command]
fn now_playing(song: Option<media::Song>, on: bool, pos: i64, dur: i64) {
    #[cfg(windows)]
    if let Err(e) = media::show(song, on, pos, dur) {
        eprintln!("media controls: {e}");
    }
    #[cfg(not(windows))]
    let _ = (song, on, pos, dur);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_client_ids_leave_the_clipboard() {
        assert_eq!(client_id(" 0123456789abcdef0123456789ABCDEF\r\n").as_deref(), Some("0123456789abcdef0123456789ABCDEF"));
        assert!(client_id("my secret password").is_none() && client_id(&"g".repeat(32)).is_none());
    }

    #[test]
    fn themes_never_overwrite_or_escape() {
        let dir = std::env::temp_dir().join(format!("kaiku-themes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = save_new(&dir, "../..\\Neon: 1", b"a").unwrap();
        let b = save_new(&dir, "../..\\Neon: 1", b"b").unwrap();
        assert!(a.ends_with("Kaiku Neon 1.kaikutheme") && b.ends_with("Kaiku Neon 1 2.kaikutheme"), "{a} {b}");
        assert_eq!(std::path::Path::new(&a).parent(), Some(dir.as_path()));
        assert_eq!(std::fs::read(&a).unwrap(), b"a");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

static SHOWN: AtomicBool = AtomicBool::new(false);

/// Started by Windows and not opened yet: stay in the tray.
fn quiet() -> bool {
    !SHOWN.load(Ordering::Relaxed) && std::env::args().any(|a| a == autostart::FLAG)
}

/// WebView2 isn't told when its window is hidden or minimized. Asleep, the page stops drawing and gives memory back.
fn awake(app: &AppHandle, on: bool) {
    static NOW: AtomicBool = AtomicBool::new(true);
    if NOW.swap(on, Ordering::Relaxed) == on {
        return;
    }
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window("main") {
        use webview2_com::Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, ICoreWebView2_19};
        let _ = w.with_webview(move |v| unsafe {
            let c = v.controller();
            let _ = c.SetIsVisible(on);
            // Older WebView2 versions can't do this.
            if let Ok(page) = c.CoreWebView2().and_then(|p| windows::core::Interface::cast::<ICoreWebView2_19>(&p)) {
                let _ = page.SetMemoryUsageTargetLevel(if on { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW });
            }
        });
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// Gaming mode. Behind a game Kaiku sleeps, on another screen it only drops its effects, and a few keys work from inside the game.
#[cfg_attr(not(windows), allow(dead_code))]
async fn watch_games(app: AppHandle) {
    const KEYS: [Code; 5] = [Code::Space, Code::ArrowLeft, Code::ArrowRight, Code::ArrowUp, Code::ArrowDown];
    let (mut on, mut behind) = (false, false);
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        let Some(w) = app.get_webview_window("main") else { continue };
        let game = if app.state::<Config>().get().game { game::running(&w) } else { None };
        if game.is_some() != on {
            on = !on;
            let _ = app.emit("game", on);
            for key in KEYS.map(|k| Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), k)) {
                // The game or another app may hold one. The others still work.
                let _ = if on { app.global_shortcut().register(key) } else { app.global_shortcut().unregister(key) };
            }
        }
        // The mini player stays on top of the game.
        if game == Some(true) && !w.is_always_on_top().unwrap_or(false) {
            behind = true;
            awake(&app, false);
        } else if behind {
            behind = false;
            awake(&app, w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false));
        }
    }
}

fn show(app: &AppHandle) {
    SHOWN.store(true, Ordering::Relaxed);
    awake(app, true);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show().and_then(|_| w.unminimize()).and_then(|_| w.set_focus());
    }
}

#[cfg(not(target_os = "linux"))]
fn tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::{menu::MenuBuilder, tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent}};
    let menu = MenuBuilder::new(app)
        .text("show", "Open Kaiku")
        .separator()
        .text("MediaPlayPause", "Play or pause")
        .text("MediaTrackNext", "Next")
        .text("MediaTrackPrevious", "Previous")
        .separator()
        .text("quit", "Quit")
        .build()?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().expect("bundled icon").clone())
        .tooltip("Kaiku")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "show" => show(app),
            "quit" => app.exit(0),
            key => drop(app.emit("media", key)),
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
fn open_spotify(app: AppHandle, url: String) -> Result<(), String> {
    // "spotify:" alone opens the Spotify app.
    if url != "spotify:" && !["https://open.spotify.com/", "https://developer.spotify.com/"].iter().any(|h| url.starts_with(h)) {
        return Err("That link isn't allowed.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn mini(win: WebviewWindow, on: bool) -> Result<(), String> {
    /// The size to go back to, and whether the window filled the screen.
    static BEFORE: Mutex<Option<(LogicalSize<f64>, bool)>> = Mutex::new(None);
    let resize = || {
        let full = win.is_maximized()?;
        win.unmaximize()?;
        let (size, full) = if on {
            *BEFORE.lock().unwrap() = Some((win.inner_size()?.to_logical(win.scale_factor()?), full));
            (LogicalSize::new(340., 600.), false)
        } else {
            BEFORE.lock().unwrap().take().unwrap_or((LogicalSize::new(1280., 820.), false))
        };
        win.set_always_on_top(on)?;
        win.set_size(size)?;
        if full { win.maximize() } else { Ok(()) }
    };
    resize().map_err(|e: tauri::Error| e.to_string())
}

/// The newer version's number, if there is one.
#[tauri::command]
async fn update_check() -> Result<Option<String>, String> {
    Ok(update::check().await?.map(|u| u.version))
}

/// Downloads, verifies the checksum, installs and restarts.
#[tauri::command]
async fn update_install(app: AppHandle, p: State<'_, Soloist>, cfg: State<'_, Config>) -> Result<(), String> {
    let Some(new) = update::check().await? else { return Ok(()) };
    let file = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("Kaiku-update.exe");
    new.download(&file).await?;
    // The setup file may end this process at any time, so stop Soloist first.
    p.stop().await;
    if let Err(e) = update::install(&file) {
        let _ = p.start(&cfg.get()).await;
        return Err(e);
    }
    app.exit(0);
    Ok(())
}

fn main() {
    if std::env::args().any(|a| a == stand_in::FLAG) {
        let _ = stand_in::set(false);
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|a| a == autostart::FLAG) {
                show(app);
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED).build())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, key, e| {
                    if e.state == ShortcutState::Pressed {
                        let _ = app.emit("media", key.key.to_string());
                    }
                })
                .build(),
        )
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let file = dir.join("settings.json");
            let now: Settings = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
            let (eq, fade) = (now.eq, now.fade);
            // An old one is replaced first, and the page shows how far that is.
            let early = now.key && !now.stale() && now.exe().is_some();
            // Again at every start, because Spotify's updates can make its shortcuts anew.
            if now.stand_in {
                std::thread::spawn(|| stand_in::set(true));
            }
            app.manage(Config { file, now: Mutex::new(now) });
            app.manage(Spotify::new(&dir));
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move { h.state::<Spotify>().warm().await });
            let h = app.handle().clone();
            let player = Soloist::new(dir.join("soloist"), Arc::new(move |v| drop(h.emit("player", v))), early);
            player.eq.set(eq);
            player.eq.set_fade(fade);
            app.manage(player);
            // It needs seconds to connect, and so does the page to load. Side by side, music is ready sooner.
            if early {
                let h = app.handle().clone();
                tauri::async_runtime::spawn(async move { h.state::<Soloist>().start_early(&h.state::<Config>().get()).await });
            }
            // The slowest part, so only what the page needs comes before it. After a restart, the tray icon alone held it up by half a second.
            let w = tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?.build()?;
            #[cfg(not(target_os = "linux"))]
            tray(app)?;
            #[cfg(windows)]
            {
                let h = app.handle().clone();
                taskbar::attach(w.hwnd()?.0 as isize, move |key| drop(h.emit("media", key)));
                let h = app.handle().clone();
                if let Err(e) = media::attach(w.hwnd()?.0 as isize, move |key| drop(h.emit("media", key))) {
                    eprintln!("media controls: {e}");
                }
            }
            // Should the page fail to load, an odd window beats none.
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                if !SHOWN.load(Ordering::Relaxed) && !quiet() {
                    show(w.app_handle());
                }
            });
            #[cfg(windows)]
            tauri::async_runtime::spawn(watch_games(app.handle().clone()));
            // Another player, or Wayland, may already hold these keys. The app works without them.
            for code in [Code::MediaPlayPause, Code::MediaTrackNext, Code::MediaTrackPrevious] {
                if let Err(e) = app.global_shortcut().register(Shortcut::new(None, code)) {
                    eprintln!("media key {code}: {e}");
                }
            }
            Ok(())
        })
        .on_window_event(|win, e| {
            // A minimized window reports no size.
            if let tauri::WindowEvent::Resized(size) = e {
                awake(win.app_handle(), size.width > 0);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = e
                && cfg!(not(target_os = "linux"))
                && win.state::<Config>().get().tray
            {
                api.prevent_close();
                let _ = win.hide();
                awake(win.app_handle(), false);
            }
        })
        .invoke_handler(tauri::generate_handler![
            status, login, logout, api, player_start, player_send, player_key, player_options, set_tray, set_autostart, set_stand_in, set_game, save_volume, set_eq, set_fade, eq_levels, ready_to_show, save_theme, copied_id, taskbar_playing, now_playing, lyrics::lyrics, open_spotify, mini, update_check, update_install
        ])
        .build(tauri::generate_context!())
        .expect("Kaiku failed to start")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                tauri::async_runtime::block_on(app.state::<Soloist>().stop());
            }
        });
}
