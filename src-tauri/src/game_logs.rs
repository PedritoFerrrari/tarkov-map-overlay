//! Descobre em que mapa o jogador está lendo os logs do EFT (só leitura, como o TarkovMonitor).
//!
//! O jogo cria uma pasta `Logs/log_AAAA.MM.DD_H-MM-SS_<versão>/` a cada execução e escreve no
//! `... application_000.log` dela. Ao carregar um raid aparecem as linhas:
//!   `...|application|scene preset path:maps/customs_preset.bundle ...`
//!   `...|application|TRACE-NetworkGameCreate profileStatus: '... Location: bigmap, ...'`
//! O frontend converte esses ids na chave do mapa (mapKeyFromGameId).
//!
//! O mesmo laço acompanha o notifications log da pasta mais recente (missões, ver quests.rs).

use crate::quests::{self, NotificationParser};
use crate::{lock, SharedState};
use regex::Regex;
use serde::Serialize;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const POLL: Duration = Duration::from_secs(1);
/// De quanto em quanto tempo procurar uma pasta de log mais nova (o jogo foi reiniciado).
const FOLDER_CHECK: Duration = Duration::from_secs(5);
/// De quanto em quanto tempo tentar de novo encontrar a pasta Logs quando ela não foi achada.
const LOGS_DIR_RETRY: Duration = Duration::from_secs(30);

static SCENE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"scene preset path:(maps/[A-Za-z0-9_]+\.bundle)").expect("regex válida")
});
static LOCATION_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"Location: ([^,'\s]+)").expect("regex válida"));
static LOG_FOLDER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^log_(\d{4})\.(\d{2})\.(\d{2})_(\d{1,2})-(\d{2})-(\d{2})").expect("regex válida")
});
static STEAM_LIBRARY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""path"\s+"([^"]+)""#).expect("regex válida"));

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapDetected {
    /// `nameId` (ex.: "bigmap") ou caminho da cena (ex.: "maps/customs_preset.bundle").
    pub game_id: String,
    pub source: &'static str,
    /// true quando veio da leitura inicial de um log que já existia (raid anterior ou em curso).
    pub initial: bool,
}

/// Extrai o id do mapa de uma linha do application log, se for uma das linhas de carregamento.
pub fn parse_map_line(line: &str) -> Option<(String, &'static str)> {
    if line.contains("application|scene preset path:") {
        return SCENE_RE
            .captures(line)
            .map(|c| (c[1].to_string(), "scene"));
    }
    if line.contains("application|TRACE-NetworkGameCreate profileStatus") {
        return LOCATION_RE
            .captures(line)
            .map(|c| (c[1].to_string(), "location"));
    }
    None
}

/// Caminhos das bibliotecas no `steamapps/libraryfolders.vdf` da Steam.
pub fn parse_library_folders(vdf: &str) -> Vec<PathBuf> {
    STEAM_LIBRARY_RE
        .captures_iter(vdf)
        .map(|c| PathBuf::from(c[1].replace("\\\\", "\\")))
        .collect()
}

/// Onde o EFT costuma estar instalado (launcher da BSG e bibliotecas da Steam), sem registry.
fn candidate_logs_dirs() -> Vec<PathBuf> {
    let mut installs: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for letter in b'C'..=b'Z' {
            let root = PathBuf::from(format!("{}:\\", letter as char));
            if !root.is_dir() {
                continue;
            }
            let bsg = root.join("Battlestate Games");
            installs.push(bsg.join("Escape from Tarkov"));
            installs.push(bsg.join("EFT"));
            for steam in [
                root.join("Program Files (x86)").join("Steam"),
                root.join("Program Files").join("Steam"),
                root.join("Steam"),
                root.join("SteamLibrary"),
            ] {
                let vdf = steam.join("steamapps").join("libraryfolders.vdf");
                let libraries = fs::read_to_string(&vdf)
                    .map(|text| parse_library_folders(&text))
                    .unwrap_or_default();
                for library in libraries.into_iter().chain([steam]) {
                    installs.push(library.join("steamapps").join("common").join("Escape from Tarkov"));
                }
            }
        }
    }
    installs
        .into_iter()
        .flat_map(|i| [i.join("Logs"), i.join("build").join("Logs")])
        .collect()
}

/// Pasta Logs a usar: a configurada na interface, ou a primeira encontrada automaticamente.
pub fn find_logs_dir(custom: Option<&Path>) -> Option<PathBuf> {
    match custom {
        Some(dir) => dir.is_dir().then(|| dir.to_path_buf()),
        None => candidate_logs_dirs().into_iter().find(|d| d.is_dir()),
    }
}

/// Pastas `log_...` em ordem cronológica (pela data no nome; a hora não tem zero à esquerda).
pub fn log_folders(logs_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(logs_dir) else {
        return Vec::new();
    };
    let mut folders: Vec<(Vec<u32>, PathBuf)> = entries
        .filter_map(Result::ok)
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let c = LOG_FOLDER_RE.captures(&name)?;
            let key: Vec<u32> = (1..=6).filter_map(|i| c[i].parse().ok()).collect();
            Some((key, e.path()))
        })
        .collect();
    folders.sort_by(|a, b| a.0.cmp(&b.0));
    folders.into_iter().map(|(_, path)| path).collect()
}

pub fn latest_log_folder(logs_dir: &Path) -> Option<PathBuf> {
    log_folders(logs_dir).pop()
}

/// O application log mais recente da pasta (`... application_000.log`, `..._001.log`, ...).
pub fn application_log(folder: &Path) -> Option<PathBuf> {
    fs::read_dir(folder)
        .ok()?
        .filter_map(Result::ok)
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_lowercase();
            name.contains("application") && name.ends_with(".log")
        })
        .max_by_key(|e| {
            let modified = e.metadata().and_then(|m| m.modified()).ok();
            (modified, e.file_name())
        })
        .map(|e| e.path())
}

/// Lê só o que foi acrescentado ao arquivo desde a última leitura.
pub struct Tail {
    pub path: PathBuf,
    offset: u64,
    partial: String,
}

impl Tail {
    pub fn new(path: PathBuf) -> Self {
        Tail { path, offset: 0, partial: String::new() }
    }

    /// Linhas completas novas (a última linha incompleta fica guardada para a próxima leitura).
    pub fn read_new_lines(&mut self) -> io::Result<Vec<String>> {
        let len = fs::metadata(&self.path)?.len();
        if len < self.offset {
            // Arquivo recriado/truncado.
            self.offset = 0;
            self.partial.clear();
        }
        if len == self.offset {
            return Ok(Vec::new());
        }
        let mut file = File::open(&self.path)?;
        file.seek(SeekFrom::Start(self.offset))?;
        let mut buf = Vec::new();
        file.take(len - self.offset).read_to_end(&mut buf)?;
        self.offset += buf.len() as u64;

        let text = std::mem::take(&mut self.partial) + &String::from_utf8_lossy(&buf);
        let mut lines: Vec<String> = text
            .split('\n')
            .map(|l| l.trim_end_matches('\r').to_string())
            .collect();
        self.partial = lines.pop().unwrap_or_default();
        Ok(lines)
    }
}

/// Linhas do application log que interessam fora do mapa: troca de perfil (missões).
fn watch_profile(app: &AppHandle, state: &SharedState, logs_dir: &Path, lines: &[String]) {
    let mut mode = None;
    for line in lines {
        if let Some(m) = quests::parse_session_mode(line) {
            mode = Some(m);
        }
        if let Some(profile) = quests::parse_profile_line(line) {
            quests::note_profile(app, state, logs_dir, profile, mode.clone());
        }
    }
}

fn emit(app: &AppHandle, state: &SharedState, game_id: String, source: &'static str, initial: bool) {
    println!("Mapa detetado no log: {game_id} ({source}{})", if initial { ", leitura inicial" } else { "" });
    lock(&state.status).last_map_id = Some(game_id.clone());
    let _ = app.emit("map-detected", MapDetected { game_id, source, initial });
}

pub fn start_watcher(app: AppHandle, state: SharedState) {
    thread::spawn(move || {
        let mut logs_dir: Option<PathBuf> = None;
        let mut used_custom: Option<Option<PathBuf>> = None;
        let mut last_dir_search: Option<Instant> = None;
        let mut last_folder_check: Option<Instant> = None;
        let mut tail: Option<Tail> = None;
        let mut notifications: Option<(Tail, NotificationParser)> = None;

        loop {
            let custom = lock(&state.settings).custom_logs_dir.clone();
            let dir_missing = !logs_dir.as_deref().is_some_and(Path::is_dir);
            let retry_due = last_dir_search.is_none_or(|t| t.elapsed() >= LOGS_DIR_RETRY);
            if used_custom.as_ref() != Some(&custom) || (dir_missing && retry_due) {
                let found = find_logs_dir(custom.as_deref());
                if found != logs_dir {
                    tail = None;
                    notifications = None;
                    last_folder_check = None;
                    if let Some(dir) = &found {
                        quests::spawn_scan(app.clone(), state.clone(), dir.clone());
                    }
                }
                logs_dir = found;
                used_custom = Some(custom);
                last_dir_search = Some(Instant::now());
                let mut status = lock(&state.status);
                status.logs_dir = logs_dir.as_ref().map(|d| d.display().to_string());
                if logs_dir.is_none() {
                    status.log_file = None;
                }
            }

            if let Some(dir) = &logs_dir {
                if last_folder_check.is_none_or(|t| t.elapsed() >= FOLDER_CHECK) {
                    last_folder_check = Some(Instant::now());
                    let folder = latest_log_folder(dir);
                    let notifications_path = folder.as_deref().and_then(quests::notifications_log);
                    if notifications_path.as_ref() != notifications.as_ref().map(|(t, _)| &t.path) {
                        // Lido desde o início: o que já estava no histórico é ignorado (merge).
                        notifications = notifications_path
                            .map(|p| (Tail::new(p), NotificationParser::default()));
                    }
                    let latest = folder.and_then(|f| application_log(&f));
                    if latest.as_ref() != tail.as_ref().map(|t| &t.path) {
                        lock(&state.status).log_file =
                            latest.as_ref().map(|p| p.display().to_string());
                        tail = latest.map(|path| {
                            // Leitura inicial: só interessa o último mapa carregado neste log.
                            let mut t = Tail::new(path);
                            let lines = t.read_new_lines().unwrap_or_default();
                            watch_profile(&app, &state, dir, &lines);
                            let last = lines.iter().filter_map(|l| parse_map_line(l)).last();
                            if let Some((id, source)) = last {
                                emit(&app, &state, id, source, true);
                            }
                            t
                        });
                    }
                }
                if let Some(t) = &mut tail {
                    match t.read_new_lines() {
                        Ok(lines) => {
                            watch_profile(&app, &state, dir, &lines);
                            for (id, source) in lines.iter().filter_map(|l| parse_map_line(l)) {
                                emit(&app, &state, id, source, false);
                            }
                        }
                        Err(_) => tail = None,
                    }
                }
                if let Some((t, parser)) = &mut notifications {
                    match t.read_new_lines() {
                        Ok(lines) => {
                            for event in lines.iter().filter_map(|l| parser.feed(l)) {
                                quests::record_live(&app, &state, event);
                            }
                        }
                        Err(_) => notifications = None,
                    }
                }
            }
            thread::sleep(POLL);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn parses_scene_and_location_lines() {
        let scene = "2024-12-29 20:15:01.123|0.16.0.1.33000|Info|application|scene preset path:maps/customs_preset.bundle rcid:customs.ScenesPreset.asset";
        assert_eq!(
            parse_map_line(scene),
            Some(("maps/customs_preset.bundle".to_string(), "scene"))
        );
        let location = "2024-12-29 20:16:40.456|0.16.0.1.33000|Info|application|TRACE-NetworkGameCreate profileStatus: 'Profileid: 123, Status: Busy, RaidMode: Online, Ip: 1.2.3.4, Port: 17000, Location: bigmap, Sid: abc, GameMode: deathmatch, shortId: ABC123'";
        assert_eq!(parse_map_line(location), Some(("bigmap".to_string(), "location")));
        assert_eq!(parse_map_line("2024-12-29 20:16:40.456|x|Info|application|GameStarted"), None);
    }

    #[test]
    fn reads_steam_library_folders() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\SteamLibrary\"\n\t}\n}";
        assert_eq!(
            parse_library_folders(vdf),
            vec![
                PathBuf::from("C:\\Program Files (x86)\\Steam"),
                PathBuf::from("D:\\SteamLibrary")
            ]
        );
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tarkov-overlay-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn picks_newest_log_folder_by_name_date() {
        let logs = temp_dir("folders");
        for name in [
            "log_2024.12.29_9-05-00_0.16.0.1",
            "log_2024.12.29_10-01-00_0.16.0.1",
            "log_2024.12.28_23-59-59_0.16.0.1",
            "not_a_log_folder",
        ] {
            fs::create_dir_all(logs.join(name)).unwrap();
        }
        let latest = latest_log_folder(&logs).unwrap();
        assert!(latest.ends_with("log_2024.12.29_10-01-00_0.16.0.1"), "{latest:?}");
        let names: Vec<String> = log_folders(&logs)
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            names,
            [
                "log_2024.12.28_23-59-59_0.16.0.1",
                "log_2024.12.29_9-05-00_0.16.0.1",
                "log_2024.12.29_10-01-00_0.16.0.1"
            ]
        );
        fs::remove_dir_all(&logs).unwrap();
    }

    #[test]
    fn tail_returns_only_complete_new_lines() {
        let dir = temp_dir("tail");
        let file = dir.join("2024.12.29_10-01-00_0.16.0.1 application_000.log");
        fs::write(&file, "one\r\ntwo\nthr").unwrap();
        assert_eq!(application_log(&dir), Some(file.clone()));

        let mut tail = Tail::new(file.clone());
        assert_eq!(tail.read_new_lines().unwrap(), vec!["one", "two"]);
        assert!(tail.read_new_lines().unwrap().is_empty());

        let mut f = fs::OpenOptions::new().append(true).open(&file).unwrap();
        write!(f, "ee\nfour\n").unwrap();
        assert_eq!(tail.read_new_lines().unwrap(), vec!["three", "four"]);
        fs::remove_dir_all(&dir).unwrap();
    }
}
