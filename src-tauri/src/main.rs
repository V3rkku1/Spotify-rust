#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod soloist;
mod spotify;

use serde_json::{Value, json};
use soloist::{Settings, Soloist};
use spotify::{ApiError, Spotify, write_private};
use std::{path::PathBuf, sync::{Arc, Mutex}};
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
    Ok(json!({"client_id": client_id, "logged_in": logged_in, "soloist": s.exe(), "normalization": s.normalization, "exclusive": s.exclusive}))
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
async fn player_pick(cfg: State<'_, Config>) -> Result<Option<PathBuf>, String> {
    let Some(f) = rfd::AsyncFileDialog::new().set_title("Choose the Soloist program").pick_file().await else { return Ok(None) };
    let path = f.path().to_path_buf();
    cfg.set(Settings { soloist: Some(path.clone()), ..cfg.get() })?;
    Ok(Some(path))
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
fn open_spotify(app: AppHandle, url: String) -> Result<(), String> {
    if !["https://open.spotify.com/", "https://developer.spotify.com/"].iter().any(|h| url.starts_with(h)) {
        return Err("Not a Spotify link.".into());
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
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize().and_then(|_| w.set_focus());
            }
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
            app.manage(Config { file, now: Mutex::new(now) });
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
        .invoke_handler(tauri::generate_handler![
            status, login, logout, api, player_start, player_send, player_key, player_pick, player_options, open_spotify, mini, update_check, update_install
        ])
        .build(tauri::generate_context!())
        .expect("Kaiku failed to start")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                tauri::async_runtime::block_on(app.state::<Soloist>().stop());
            }
        });
}
