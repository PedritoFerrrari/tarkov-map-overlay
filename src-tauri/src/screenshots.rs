//! Lê a posição do jogador do nome dos screenshots do EFT
//! (`2024-01-01[12-00]_x, y, z_qx, qy, qz, qw_... (0).png`).

use crate::{lock, SharedState};
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::LazyLock;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// Intervalo para voltar a procurar a pasta quando ela ainda não existe.
const FOLDER_RETRY: Duration = Duration::from_secs(5);
/// Um mesmo arquivo gera vários eventos (criação + escrita); ignoramos repetições neste prazo.
const DEDUPE_WINDOW: Duration = Duration::from_secs(60);
/// Espera antes de apagar um screenshot, para o jogo terminar de gravar o PNG.
const DELETE_DELAY: Duration = Duration::from_secs(3);
const DELETE_ATTEMPTS: u32 = 5;

static SCREENSHOT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)",
    )
    .expect("regex válida")
});

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerPositionPayload {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub yaw: f64,
    pub filename: String,
    pub timestamp: u64,
}

/// (x, y, z, yaw em graus). Yaw 0 = olhando para +z, 90 = para +x.
pub fn parse_screenshot_filename(filename: &str) -> Option<(f64, f64, f64, f64)> {
    let caps = SCREENSHOT_RE.captures(filename)?;
    let n = |i: usize| caps.get(i)?.as_str().parse::<f64>().ok();
    let (x, y, z) = (n(1)?, n(2)?, n(3)?);
    let (qx, qy, qz, qw) = (n(4)?, n(5)?, n(6)?, n(7)?);

    // Direção para a frente (0, 0, 1) rodada pelo quaternion, projetada no plano XZ.
    let siny_cosp = 2.0 * (qw * qy + qx * qz);
    let cosy_cosp = 1.0 - 2.0 * (qy * qy + qx * qx);
    let yaw = siny_cosp.atan2(cosy_cosp).to_degrees();

    Some((x, y, z, yaw))
}

pub fn official_screenshots_dir() -> Option<PathBuf> {
    dirs::document_dir().map(|d| d.join("Escape from Tarkov").join("Screenshots"))
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Emite `player-position` se o nome tiver coordenadas. Devolve se emitiu.
pub fn emit_position(app: &AppHandle, filename: &str) -> bool {
    match parse_screenshot_filename(filename) {
        Some((x, y, z, yaw)) => {
            println!("Posição: x {x:.2}, y {y:.2}, z {z:.2}, yaw {yaw:.2} ({filename})");
            let _ = app.emit(
                "player-position",
                PlayerPositionPayload {
                    x,
                    y,
                    z,
                    yaw,
                    filename: filename.to_string(),
                    timestamp: now_unix_secs(),
                },
            );
            true
        }
        None => {
            println!("Screenshot sem coordenadas, ignorado: {filename}");
            false
        }
    }
}

/// Lembra os nomes processados recentemente para tratar cada screenshot uma vez só.
#[derive(Default)]
pub struct RecentFiles {
    seen: HashMap<String, Instant>,
}

impl RecentFiles {
    /// true na primeira vez que o nome aparece dentro da janela de deduplicação.
    pub fn first_time(&mut self, name: &str, now: Instant) -> bool {
        self.seen
            .retain(|_, at| now.duration_since(*at) < DEDUPE_WINDOW);
        if self.seen.contains_key(name) {
            return false;
        }
        self.seen.insert(name.to_string(), now);
        true
    }
}

fn is_png(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("png"))
}

fn schedule_delete(path: PathBuf) {
    thread::spawn(move || {
        thread::sleep(DELETE_DELAY);
        for attempt in 1..=DELETE_ATTEMPTS {
            match fs::remove_file(&path) {
                Ok(()) => {
                    println!("Screenshot apagado: {}", path.display());
                    return;
                }
                Err(e) if attempt == DELETE_ATTEMPTS => {
                    eprintln!("Não foi possível apagar {}: {e}", path.display());
                }
                Err(_) => thread::sleep(Duration::from_secs(2)),
            }
        }
    });
}

fn handle_path(app: &AppHandle, state: &SharedState, path: &Path, recent: &mut RecentFiles) {
    if !is_png(path) {
        return;
    }
    let Some(filename) = path.file_name().and_then(|n| n.to_str()) else {
        return;
    };
    if !recent.first_time(filename, Instant::now()) {
        return;
    }
    // Só o nome do arquivo é lido, então não é preciso esperar o jogo terminar de gravar.
    if emit_position(app, filename) && lock(&state.settings).delete_screenshots {
        schedule_delete(path.to_path_buf());
    }
}

fn watch_dir(
    app: &AppHandle,
    state: &SharedState,
    dir: &Path,
    recent: &mut RecentFiles,
) -> notify::Result<()> {
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = RecommendedWatcher::new(tx, Config::default())?;
    watcher.watch(dir, RecursiveMode::NonRecursive)?;
    println!("A observar screenshots em {}", dir.display());

    loop {
        match rx.recv_timeout(FOLDER_RETRY) {
            Ok(Ok(event)) => {
                if matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_)) {
                    for path in &event.paths {
                        handle_path(app, state, path, recent);
                    }
                }
            }
            Ok(Err(e)) => eprintln!("Erro do watcher de screenshots: {e:?}"),
            // A pasta pode ter sido apagada ou renomeada: volta a procurá-la.
            Err(RecvTimeoutError::Timeout) if !dir.is_dir() => return Ok(()),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

/// Observa a pasta de screenshots do EFT. Se ela ainda não existir (jogo recém-instalado, nenhum
/// screenshot tirado), continua a procurá-la em vez de desistir.
pub fn start_watcher(app: AppHandle, state: SharedState) {
    thread::spawn(move || {
        let mut recent = RecentFiles::default();
        loop {
            let dir = official_screenshots_dir();
            let found = dir.as_deref().is_some_and(Path::is_dir);
            {
                let mut status = lock(&state.status);
                status.screenshots_dir = dir.as_ref().map(|d| d.display().to_string());
                status.screenshots_dir_found = found;
            }
            if let Some(dir) = dir.filter(|_| found) {
                if let Err(e) = watch_dir(&app, &state, &dir, &mut recent) {
                    eprintln!("Erro ao observar {}: {e}", dir.display());
                }
            }
            thread::sleep(FOLDER_RETRY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_real_screenshot_name() {
        let name = "2024-12-29[20-15]_25.80, 26.51, -382.76_0.05505, -0.76185, 0.06531, 0.64210_16.71 (0).png";
        let (x, y, z, yaw) = parse_screenshot_filename(name).expect("coordenadas");
        assert_eq!((x, y, z), (25.80, 26.51, -382.76));
        assert!((yaw - -99.75).abs() < 0.1, "yaw {yaw}");
    }

    #[test]
    fn yaw_follows_unity_heading() {
        // Rotação pura em torno de Y por θ: q = (0, sin θ/2, 0, cos θ/2).
        for deg in [0.0_f64, 45.0, 90.0, 135.0, -90.0] {
            let half = deg.to_radians() / 2.0;
            let name = format!("x_1.00, 2.00, 3.00_0, {:.5}, 0, {:.5}_1 (0).png", half.sin(), half.cos());
            let (_, _, _, yaw) = parse_screenshot_filename(&name).unwrap();
            assert!((yaw - deg).abs() < 0.01, "{deg} -> {yaw}");
        }
    }

    #[test]
    fn ignores_names_without_coordinates() {
        assert!(parse_screenshot_filename("2024-12-29[20-15]_screenshot (0).png").is_none());
    }

    #[test]
    fn each_file_is_handled_once_per_window() {
        let mut recent = RecentFiles::default();
        let t0 = Instant::now();
        assert!(recent.first_time("a.png", t0));
        assert!(!recent.first_time("a.png", t0 + Duration::from_secs(1)));
        assert!(recent.first_time("b.png", t0 + Duration::from_secs(1)));
        assert!(recent.first_time("a.png", t0 + DEDUPE_WINDOW + Duration::from_secs(1)));
    }
}
