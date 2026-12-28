use notify::{RecursiveMode, Watcher};
use regex::Regex;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

#[derive(Serialize, Clone)]
struct PlayerPosition {
    x: f64,
    y: f64,
    z: f64,
    yaw: f64,
    filename: String,
}

fn parse_screenshot_filename(filename: &str) -> Option<PlayerPosition> {
    // Format: YYYY-MM-DD[HH-MM]_x, y, z_qx, qy, qz, qw.png
    // Example: 2023-10-27[12-00]_-100.5, 50.0, 200.2_0.0, 0.707, 0.0, 0.707.png
    let re = Regex::new(
        r".*?_([\d.-]+), ([\d.-]+), ([\d.-]+)_([\d.-]+), ([\d.-]+), ([\d.-]+), ([\d.-]+)\.png$",
    )
    .ok()?;
    let caps = re.captures(filename)?;

    let x = caps[1].parse::<f64>().ok()?;
    let y = caps[2].parse::<f64>().ok()?;
    let z = caps[3].parse::<f64>().ok()?;
    let qx = caps[4].parse::<f64>().ok()?;
    let qy = caps[5].parse::<f64>().ok()?;
    let qz = caps[6].parse::<f64>().ok()?;
    let qw = caps[7].parse::<f64>().ok()?;

    // Calculate yaw (rotation around Y axis) from quaternion
    // Standard formula for Y-up: atan2(2*(qy*qw + qx*qz), 1 - 2*(qy*qy + qz*qz))
    let yaw = (2.0 * (qy * qw + qx * qz)).atan2(1.0 - 2.0 * (qy * qy + qz * qz));
    let yaw_deg = yaw.to_degrees();

    Some(PlayerPosition {
        x,
        y,
        z,
        yaw: yaw_deg,
        filename: filename.to_string(),
    })
}

#[tauri::command]
fn create_mock_screenshot(app: AppHandle) -> Result<(), String> {
    let path = get_screenshot_dir();
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;

    let filename =
        "2026-12-28[12-00]_150.0, 20.0, -300.0_0.0, 0.707, 0.0, 0.707.png".to_string();
    let file_path = path.join(&filename);
    std::fs::write(&file_path, b"").map_err(|e| e.to_string())?;

    let payload = PlayerPosition {
        x: 150.0,
        y: 20.0,
        z: -300.0,
        yaw: 90.0,
        filename,
    };

    app.emit("player-position", payload)
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn fetch_tarkov_data() -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;

    let body = serde_json::json!({
        "query": "{ maps { name normalizedName } tasks { id name trader { name } map { name normalizedName } objectives { id description type maps { name normalizedName } } } }"
    });

    let res = client
        .post("https://api.tarkov.dev/graphql")
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let status = res.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status));
    }

    res.json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())
}

fn get_screenshot_dir() -> PathBuf {
    if let Some(mut docs) = dirs::document_dir() {
        docs.push("Escape from Tarkov");
        docs.push("Screenshots");
        if docs.exists() {
            return docs;
        }
    }

    // Fallback to local mock directory
    let mut path = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    path.push("mock_screenshots");
    if !path.exists() {
        let _ = std::fs::create_dir_all(&path);
    }
    path
}

pub fn setup_watcher(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let screenshot_dir = get_screenshot_dir();
    println!("Watching directory: {:?}", screenshot_dir);

    let app_handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        match res {
            Ok(event) => {
                if event.kind.is_create() {
                    for path in event.paths {
                        if let Some(filename) = path.file_name().and_then(|n| n.to_str()) {
                            if filename.ends_with(".png") {
                                if let Some(pos) = parse_screenshot_filename(filename) {
                                    let _ = app_handle.emit("player-position", pos);
                                }
                            }
                        }
                    }
                }
            }
            Err(e) => println!("watch error: {:?}", e),
        }
    })?;

    watcher.watch(&screenshot_dir, RecursiveMode::NonRecursive)?;

    // Keep watcher alive for the lifetime of the application.
    Box::leak(Box::new(watcher));

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let click_through = Arc::new(AtomicBool::new(false));

    let f9_shortcut: Shortcut = "F9".parse().unwrap();
    let f9_id = f9_shortcut.id();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut.id() == f9_id
                        && event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed
                    {
                        if let Some(window) = app.get_webview_window("main") {
                            let current = click_through.load(Ordering::Relaxed);
                            let next = !current;
                            click_through.store(next, Ordering::Relaxed);
                            let _ = window.set_ignore_cursor_events(next);
                            println!("Click-through: {}", next);
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            create_mock_screenshot,
            fetch_tarkov_data
        ])
        .setup(move |app| {
            app.global_shortcut().register(f9_shortcut)?;

            setup_watcher(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}