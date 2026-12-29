mod game_logs;
mod quests;
mod screenshots;
mod tarkov_data;

use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

/// O que a janela lembra entre aberturas.
fn window_state_flags() -> StateFlags {
    StateFlags::POSITION | StateFlags::SIZE
}

/// Opções vindas da interface (o frontend guarda-as no localStorage e envia ao iniciar).
#[derive(Default)]
pub struct Settings {
    pub delete_screenshots: bool,
    pub custom_logs_dir: Option<PathBuf>,
}

/// O que os watchers encontraram, para mostrar no HUD.
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchStatus {
    pub screenshots_dir: Option<String>,
    pub screenshots_dir_found: bool,
    pub logs_dir: Option<String>,
    pub log_file: Option<String>,
    pub last_map_id: Option<String>,
}

#[derive(Default)]
pub struct Shared {
    pub settings: Mutex<Settings>,
    pub status: Mutex<WatchStatus>,
    pub quests: Mutex<quests::QuestHistory>,
    /// Cada releitura do histórico ganha um número; só a mais nova grava o resultado.
    pub quest_scan_generation: AtomicU64,
}

pub type SharedState = Arc<Shared>;

/// Um thread que entrou em pânico não deve derrubar os outros: usa o valor mesmo assim.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
fn configure_watchers(
    state: State<'_, SharedState>,
    delete_screenshots: bool,
    logs_dir: Option<String>,
) {
    let mut settings = lock(&state.settings);
    settings.delete_screenshots = delete_screenshots;
    settings.custom_logs_dir = logs_dir
        .map(|d| d.trim().to_string())
        .filter(|d| !d.is_empty())
        .map(PathBuf::from);
}

#[tauri::command]
fn get_watch_status(state: State<'_, SharedState>) -> WatchStatus {
    lock(&state.status).clone()
}

#[tauri::command]
fn get_quest_history(state: State<'_, SharedState>) -> quests::QuestHistory {
    lock(&state.quests).clone()
}

/// Simula um screenshot na posição dada (o frontend manda um ponto do mapa selecionado).
#[tauri::command]
fn create_mock_screenshot(app: tauri::AppHandle, x: f64, y: f64, z: f64) -> Result<String, String> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let yaw = (nanos % 360) as f64;
    let half = yaw.to_radians() / 2.0;
    let filename = format!(
        "mock_{}_{x:.2}, {y:.2}, {z:.2}_0.00000, {:.5}, 0.00000, {:.5}_0.00 (0).png",
        nanos / 1_000_000_000,
        half.sin(),
        half.cos()
    );
    if screenshots::emit_position(&app, &filename) {
        Ok(filename)
    } else {
        Err(format!("nome de mock inválido: {filename}"))
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let click_through = Arc::new(AtomicBool::new(false));
    let click_through_for_setup = Arc::clone(&click_through);
    let shared: SharedState = Arc::new(Shared::default());
    // Posição/tamanho mudaram desde a última gravação (gravado a cada 2 s, não só ao fechar,
    // para não perder a posição se o app for encerrado à força).
    let window_dirty = Arc::new(AtomicBool::new(false));
    let window_dirty_for_events = Arc::clone(&window_dirty);

    tauri::Builder::default()
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(window_state_flags())
                .build(),
        )
        .on_window_event(move |_window, event| {
            if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
                window_dirty_for_events.store(true, Ordering::Relaxed);
            }
        })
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
        .manage(Arc::clone(&shared))
        .setup(move |app| {
            screenshots::start_watcher(app.handle().clone(), Arc::clone(&shared));
            game_logs::start_watcher(app.handle().clone(), Arc::clone(&shared));

            let f9 = Shortcut::new(None, Code::F9);
            if let Err(e) = app.global_shortcut().register(f9) {
                eprintln!("Falha ao registrar F9: {}", e);
            }

            if let Some(window) = app.get_webview_window("main") {
                let initial = click_through_for_setup.load(Ordering::Relaxed);
                let _ = window.set_ignore_cursor_events(initial);
            }

            let handle = app.handle().clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(2));
                if window_dirty.swap(false, Ordering::Relaxed) {
                    if let Err(e) = handle.save_window_state(window_state_flags()) {
                        eprintln!("Falha ao salvar posição da janela: {e}");
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            create_mock_screenshot,
            configure_watchers,
            get_watch_status,
            get_quest_history,
            tarkov_data::fetch_tarkov_data
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
