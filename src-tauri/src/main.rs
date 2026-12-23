#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod eq;
mod lyrics;
mod soloist;
mod spotify;

use serde_json::{Value, json};
use soloist::{Settings, Soloist};
use spotify::{ApiError, Spotify, write_private};
use std::{path::PathBuf, sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}}};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, State, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;
use tauri_plugin_window_state::StateFlags;

struct Config {
    file: PathBuf,
    now: Mutex<Settings>,
}

impl Config {
    fn get(&self) -> Settings {
        self.now.lock().unwrap().clone()
    }
    fn set(&self, s: Settings) -> Result<(), String> {
        write_private(&self.file, &serde_json::to_vec(&s).unwrap()).map_err(|e| format!("Can't save settings: {e}"))?;
        *self.now.lock().unwrap() = s;
        Ok(())
    }
}

#[tauri::command]
async fn status(sp: State<'_, Spotify>, cfg: State<'_, Config>) -> Result<Value, ()> {
    let (client_id, logged_in) = sp.status().await;
    let s = cfg.get();
    Ok(json!({"client_id": client_id, "logged_in": logged_in, "soloist": s.exe(), "key": s.key, "normalization": s.normalization, "exclusive": s.exclusive, "tray": s.tray, "eq": s.eq, "eq_ready": cfg!(windows), "os": std::env::consts::OS}))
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
        Ok(exe) => {
            let s = Settings { soloist: Some(exe), fetched: soloist::now(), ..cfg.get() };
            cfg.set(s.clone())?;
            Ok(s)
        }
        Err(e) if missing || fresh => Err(e),
        Err(_) => Ok(s),
    }
}

#[tauri::command]
async fn player_start(p: State<'_, Soloist>, cfg: State<'_, Config>, fresh: bool) -> Result<(), String> {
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
    let s = Settings { key: true, ..cfg.get() };
    cfg.set(s.clone())?;
    p.start(&s).await
}

#[tauri::command]
async fn player_options(p: State<'_, Soloist>, cfg: State<'_, Config>, normalization: String, exclusive: bool) -> Result<(), String> {
    if !["auto", "off", "quiet", "normal", "loud"].contains(&normalization.as_str()) {
        return Err("Unknown volume level.".into());
    }
    let s = Settings { normalization, exclusive, ..cfg.get() };
    cfg.set(s.clone())?;
    p.start(&s).await
}

#[tauri::command]
fn set_tray(cfg: State<'_, Config>, on: bool) -> Result<(), String> {
    cfg.set(Settings { tray: on, ..cfg.get() })
}

/// Heard at once; `save` when the slider is let go.
#[tauri::command(async)]
fn set_eq(p: State<'_, Soloist>, cfg: State<'_, Config>, eq: eq::Eq, save: bool) -> Result<(), String> {
    p.eq.set(eq);
    if save { cfg.set(Settings { eq: p.eq.get(), ..cfg.get() }) } else { Ok(()) }
}

/// The window stays hidden until the page is drawn, or it opens as a white box.
#[tauri::command]
fn ready_to_show(app: AppHandle) {
    show(&app);
}

static SHOWN: AtomicBool = AtomicBool::new(false);

fn show(app: &AppHandle) {
    SHOWN.store(true, Ordering::Relaxed);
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
    if !["https://open.spotify.com/", "https://developer.spotify.com/"].iter().any(|h| url.starts_with(h)) {
        return Err("That link isn't allowed.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn mini(win: WebviewWindow, on: bool) -> Result<(), String> {
    let (w, h) = if on { (340., 600.) } else { (1280., 820.) };
    win.unmaximize().and_then(|_| win.set_always_on_top(on)).and_then(|_| win.set_size(LogicalSize::new(w, h))).map_err(|e| e.to_string())
}

/// The newer version's number, if there is one.
#[tauri::command]
async fn update_check(app: AppHandle) -> Result<Option<String>, String> {
    let found = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(found.map(|u| u.version))
}

/// Downloads, verifies the signature, installs and restarts.
#[tauri::command]
async fn update_install(app: AppHandle, p: State<'_, Soloist>, cfg: State<'_, Config>) -> Result<(), String> {
    let text = |e: tauri_plugin_updater::Error| e.to_string();
    let Some(new) = app.updater().map_err(text)?.check().await.map_err(text)? else { return Ok(()) };
    let file = new.download(|_, _| {}, || {}).await.map_err(text)?;
    // Windows installs by ending this process at once, so stop Soloist first.
    p.stop().await;
    if let Err(e) = new.install(file) {
        let _ = p.start(&cfg.get()).await;
        return Err(e.to_string());
    }
    app.restart()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show(app);
        }))
        .plugin(tauri_plugin_window_state::Builder::new().with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED).build())
        .plugin(tauri_plugin_updater::Builder::new().build())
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
            let now = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
            let cfg = Config { file, now: Mutex::new(now) };
            let eq = cfg.get().eq;
            app.manage(cfg);
            #[cfg(not(target_os = "linux"))]
            tray(app)?;
            app.manage(Spotify::new(&dir));
            let h = app.handle().clone();
            let player = Soloist::new(dir.join("soloist"), Arc::new(move |v| drop(h.emit("player", v))));
            player.eq.set(eq);
            app.manage(player);
            // Should the page fail to load, an odd window beats none.
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                if let Some(w) = h.get_webview_window("main").filter(|_| !SHOWN.load(Ordering::Relaxed)) {
                    let _ = w.show();
                }
            });
            // Another player, or Wayland, may already hold these keys. The app works without them.
            for code in [Code::MediaPlayPause, Code::MediaTrackNext, Code::MediaTrackPrevious] {
                if let Err(e) = app.global_shortcut().register(Shortcut::new(None, code)) {
                    eprintln!("media key {code}: {e}");
                }
            }
            Ok(())
        })
        .on_window_event(|win, e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e
                && cfg!(not(target_os = "linux"))
                && win.state::<Config>().get().tray
            {
                api.prevent_close();
                let _ = win.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            status, login, logout, api, player_start, player_send, player_key, player_options, set_tray, set_eq, ready_to_show, lyrics::lyrics, open_spotify, mini, update_check, update_install
        ])
        .build(tauri::generate_context!())
        .expect("Kaiku failed to start")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                tauri::async_runtime::block_on(app.state::<Soloist>().stop());
            }
        });
}
