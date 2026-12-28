use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlayerPositionPayload {
    x: f64,
    y: f64,
    z: f64,
    yaw: f64,
    filename: String,
    timestamp: u64,
}

fn resolve_screenshots_dir(app: &AppHandle) -> PathBuf {
    if let Some(docs_dir) = dirs::document_dir() {
        let official = docs_dir
            .join("Escape from Tarkov")
            .join("Screenshots");
        if official.exists() {
            return official;
        }
    }

    let fallback = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
        .join("mock_screenshots");

    let _ = fs::create_dir_all(&fallback);
    fallback
}

fn parse_screenshot_filename(filename: &str) -> Option<(f64, f64, f64, f64)> {
    // Aceita sufixos extras antes de .png (ex.: _16.71 (0).png)
    let re = Regex::new(
        r"_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)"
    )
    .ok()?;

    let caps = re.captures(filename)?;
    let x: f64 = caps.get(1)?.as_str().parse().ok()?;
    let y: f64 = caps.get(2)?.as_str().parse().ok()?;
    let z: f64 = caps.get(3)?.as_str().parse().ok()?;

    let qx: f64 = caps.get(4)?.as_str().parse().ok()?;
    let qy: f64 = caps.get(5)?.as_str().parse().ok()?;
    let qz: f64 = caps.get(6)?.as_str().parse().ok()?;
    let qw: f64 = caps.get(7)?.as_str().parse().ok()?;

    let siny_cosp = 2.0 * (qw * qy + qx * qz);
    let cosy_cosp = 1.0 - 2.0 * (qy * qy + qx * qx);
    let yaw = siny_cosp.atan2(cosy_cosp).to_degrees();

    Some((x, y, z, yaw))
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn handle_screenshot_path(app: &AppHandle, path: &Path) {
    if !path.is_file() {
        return;
    }

    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("png"))
        .unwrap_or(false);

    if !ext_ok {
        return;
    }

    let filename = match path.file_name().and_then(|n| n.to_str()) {
        Some(name) => name.to_string(),
        None => return,
    };

    println!("Arquivo detectado: {}", filename);

    match parse_screenshot_filename(&filename) {
        Some((x, y, z, yaw)) => {
            println!(
                "Parse OK -> x: {:.2}, y: {:.2}, z: {:.2}, yaw: {:.2}",
                x, y, z, yaw
            );
            let payload = PlayerPositionPayload {
                x,
                y,
                z,
                yaw,
                filename,
                timestamp: now_unix_secs(),
            };
            let _ = app.emit("player-position", payload);
        }
        None => {
            println!("Parse IGNORADO para: {}", filename);
        }
    }
}

fn start_screenshot_watcher(app: AppHandle, watch_dir: PathBuf) {
    thread::spawn(move || {
        let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

        let mut watcher = match RecommendedWatcher::new(tx, Config::default()) {
            Ok(w) => w,
            Err(e) => {
                eprintln!("Erro ao criar watcher: {}", e);
                return;
            }
        };

        if let Err(e) = watcher.watch(&watch_dir, RecursiveMode::NonRecursive) {
            eprintln!("Erro ao observar {:?}: {}", watch_dir, e);
            return;
        }

        while let Ok(res) = rx.recv() {
            match res {
                Ok(event) => {
                    let is_relevant = matches!(
                        event.kind,
                        EventKind::Create(_) | EventKind::Modify(_)
                    );
                    if !is_relevant {
                        continue;
                    }

                    for path in event.paths {
                        // Pequena pausa para evitar ler o arquivo antes do jogo terminar de gravar
                        thread::sleep(Duration::from_millis(80));
                        handle_screenshot_path(&app, &path);
                    }
                }
                Err(e) => {
                    eprintln!("watch error: {:?}", e);
                }
            }
        }
    });
}

#[tauri::command]
fn create_mock_screenshot(app: AppHandle) -> Result<String, String> {
    let dir = resolve_screenshots_dir(&app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let filename = format!(
        "mock_{}_25.80, 26.51, -382.76_0.05505, -0.76185, 0.06531, 0.64210_16.71 (0).png",
        now_unix_secs()
    );
    let file_path = dir.join(&filename);

    // PNG mínimo de 1x1 válido
    let minimal_png: [u8; 67] = [
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D,
        0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00,
        0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
        0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];

    fs::write(&file_path, minimal_png).map_err(|e| e.to_string())?;
    handle_screenshot_path(&app, &file_path);

    Ok(file_path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let click_through = Arc::new(AtomicBool::new(false));
    let click_through_for_setup = Arc::clone(&click_through);

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }

                    let f9 = Shortcut::new(None, Code::F9);
                    if shortcut == &f9 {
                        let next = !click_through.load(Ordering::Relaxed);
                        click_through.store(next, Ordering::Relaxed);

                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.set_ignore_cursor_events(next);
                        }
                        let _ = app.emit("click-through-changed", next);
                        println!("Click-through: {}", next);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let watch_dir = resolve_screenshots_dir(app.handle());
            println!("Watching directory: {:?}", watch_dir);
            start_screenshot_watcher(app.handle().clone(), watch_dir);

            let f9 = Shortcut::new(None, Code::F9);
            if let Err(e) = app.global_shortcut().register(f9) {
                eprintln!("Falha ao registrar F9: {}", e);
            }

            if let Some(window) = app.get_webview_window("main") {
                let initial = click_through_for_setup.load(Ordering::Relaxed);
                let _ = window.set_ignore_cursor_events(initial);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![create_mock_screenshot])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}