#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod eq;
mod soloist;
mod spotify;

use serde_json::{Value, json};
use soloist::{Settings, Soloist};
use spotify::{ApiError, Spotify, write_private};
use std::{path::{Path, PathBuf}, sync::{Arc, Mutex}};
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
    Ok(json!({"client_id": client_id, "logged_in": logged_in, "soloist": s.exe(), "normalization": s.normalization, "exclusive": s.exclusive, "tray": s.tray, "eq": s.eq, "eq_ready": eq::folder().is_some(), "os": std::env::consts::OS}))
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

#[tauri::command]
async fn player_start(p: State<'_, Soloist>, cfg: State<'_, Config>) -> Result<(), String> {
    p.start(&cfg.get()).await
}

#[tauri::command]
async fn player_send(p: State<'_, Soloist>, cmd: Value) -> Result<(), String> {
    p.send(cmd).await
}

#[tauri::command]
async fn player_key(p: State<'_, Soloist>, cfg: State<'_, Config>, key: String) -> Result<(), String> {
    let s = cfg.get();
    p.save_key(&s.exe().ok_or("Choose the Soloist file first.")?, &key).await?;
    p.start(&s).await
}

#[tauri::command]
async fn player_pick(p: State<'_, Soloist>, cfg: State<'_, Config>) -> Result<bool, String> {
    let Some(f) = rfd::AsyncFileDialog::new().set_title("Choose the Soloist download").pick_file().await else { return Ok(false) };
    use_player(&p, &cfg, f.path()).await
}

/// Sets up the Soloist download found in the Downloads folder. False when there is none.
#[tauri::command]
async fn player_find(app: AppHandle, p: State<'_, Soloist>, cfg: State<'_, Config>) -> Result<bool, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    match soloist::newest_archive(&dir) {
        Some(file) => use_player(&p, &cfg, &file).await,
        None => Ok(false),
    }
}

async fn use_player(p: &Soloist, cfg: &Config, file: &Path) -> Result<bool, String> {
    let exe = if soloist::is_archive(file) { p.install(file).await? } else { file.to_path_buf() };
    let s = Settings { soloist: Some(exe), ..cfg.get() };
    cfg.set(s.clone())?;
    p.start(&s).await?;
    Ok(true)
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

#[tauri::command(async)]
fn set_eq(cfg: State<'_, Config>, eq: eq::Eq) -> Result<(), String> {
    let dir = eq::folder().ok_or("Install Equalizer APO first.")?;
    eq::apply(&dir, &eq).map_err(|e| format!("Can't change Equalizer APO's settings in {}: {e}", dir.display()))?;
    cfg.set(Settings { eq, ..cfg.get() })
}

/// The equalizer filters every app, so it's only active while Kaiku runs.
fn eq_active(cfg: &Config, active: bool) {
    let eq = cfg.get().eq;
    if eq.on && let Some(dir) = eq::folder() {
        let _ = eq::apply(&dir, &eq::Eq { on: active, ..eq });
    }
}

fn show(app: &AppHandle) {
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
    if !["https://open.spotify.com/", "https://developer.spotify.com/", "https://sourceforge.net/projects/equalizerapo/"].iter().any(|h| url.starts_with(h)) {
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
            eq_active(&cfg, true);
            app.manage(cfg);
            #[cfg(not(target_os = "linux"))]
            tray(app)?;
            app.manage(Spotify::new(&dir));
            let h = app.handle().clone();
            app.manage(Soloist::new(dir.join("soloist"), Arc::new(move |v| drop(h.emit("player", v)))));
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
            status, login, logout, api, player_start, player_send, player_key, player_pick, player_find, player_options, set_tray, set_eq, open_spotify, mini, update_check, update_install
        ])
        .build(tauri::generate_context!())
        .expect("Kaiku failed to start")
        .run(|app, e| match e {
            tauri::RunEvent::Exit => {
                eq_active(&app.state::<Config>(), false);
                tauri::async_runtime::block_on(app.state::<Soloist>().stop());
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => show(app),
            _ => {}
        });
}
