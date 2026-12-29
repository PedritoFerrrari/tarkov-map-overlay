//! Progresso das missões lido dos logs do jogo (só leitura, como o TarkovMonitor).
//!
//! Cada execução do EFT tem uma pasta `Logs/log_.../` com um `... notifications_000.log`. As
//! mensagens do sistema chegam nele como:
//!
//! ```text
//! 2025-01-10 21:03:17.512 +01:00|0.16.0.2.34510|Info|push-notifications|Got notification | ChatMessageReceived
//! {
//!   "type": "new_message",
//!   "message": { "type": 10, "templateId": "59689fbd86f7740d137ebfc4 description", ... }
//! }
//! ```
//!
//! `message.type` 10/11/12 = missão iniciada/falhada/concluída e o `templateId` começa pelo id da
//! missão. Lendo todas as pastas em ordem dá para saber que missões estão ativas. O perfil (PvP e
//! PvE são perfis diferentes) vem do application log de cada pasta.

use crate::{lock, SharedState};
use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::sync::atomic::Ordering;
use std::thread;
use tauri::{AppHandle, Emitter};

/// Só o começo do application log é lido para achar o perfil (a seleção acontece ao abrir o jogo).
const PROFILE_SCAN_BYTES: u64 = 4 * 1024 * 1024;
/// Blocos JSON maiores que isto não são mensagens de missão: são descartados.
const MAX_JSON_BYTES: usize = 256 * 1024;

static HEADER_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})( [+-]\d{2}:\d{2})?\|")
        .expect("regex válida")
});
static PROFILE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?:Select(?:ed)?Profile|PrepareSelectedProfileLocally|CompleteSelectedProfile) ProfileId:([a-f0-9]+) AccountId:\d+",
    )
    .expect("regex válida")
});
static SESSION_MODE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\|Session mode: ([^\s|]+)").expect("regex válida"));
static QUEST_ID_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-f0-9]{24}$").expect("regex válida"));

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum QuestStatus {
    Started,
    Failed,
    Finished,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestEvent {
    pub quest_id: String,
    pub status: QuestStatus,
    /// Milissegundos desde 1970 (hora da linha do log).
    pub time: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestHistory {
    /// Perfil da execução mais recente do jogo; os eventos são só dele.
    pub profile_id: Option<String>,
    /// "Regular" (PvP) ou "Pve", como o jogo escreve.
    pub session_mode: Option<String>,
    /// Em ordem de tempo.
    pub events: Vec<QuestEvent>,
    pub scanned_folders: usize,
    pub scanning: bool,
}

impl QuestHistory {
    /// Junta eventos sem repetir; devolve os que eram novos.
    fn merge(&mut self, events: impl IntoIterator<Item = QuestEvent>) -> Vec<QuestEvent> {
        let mut known: HashSet<QuestEvent> = self.events.iter().cloned().collect();
        let fresh: Vec<QuestEvent> = events.into_iter().filter(|e| known.insert(e.clone())).collect();
        if !fresh.is_empty() {
            self.events.extend(fresh.iter().cloned());
            self.events.sort_by_key(|e| e.time);
        }
        fresh
    }
}

/// Hora do cabeçalho de uma linha do log, em ms. Sem fuso na linha, usa o fuso local.
pub fn parse_header_time(line: &str) -> Option<i64> {
    let c = HEADER_RE.captures(line)?;
    match c.get(2) {
        Some(tz) => DateTime::parse_from_str(
            &format!("{}{}", &c[1], tz.as_str()),
            "%Y-%m-%d %H:%M:%S%.3f %:z",
        )
        .ok()
        .map(|d| d.timestamp_millis()),
        None => {
            let naive = NaiveDateTime::parse_from_str(&c[1], "%Y-%m-%d %H:%M:%S%.3f").ok()?;
            Local.from_local_datetime(&naive).earliest().map(|d| d.timestamp_millis())
        }
    }
}

fn quest_event_from_json(json: &Value, time: i64) -> Option<QuestEvent> {
    let message = json.get("message")?;
    let status = match message.get("type")?.as_i64()? {
        10 => QuestStatus::Started,
        11 => QuestStatus::Failed,
        12 => QuestStatus::Finished,
        _ => return None,
    };
    let quest_id = message.get("templateId")?.as_str()?.split_whitespace().next()?;
    QUEST_ID_RE.is_match(quest_id).then(|| QuestEvent {
        quest_id: quest_id.to_string(),
        status,
        time,
    })
}

/// Lê o notifications log linha a linha (o JSON de cada mensagem vem nas linhas seguintes).
#[derive(Default)]
pub struct NotificationParser {
    pending: Option<Pending>,
}

struct Pending {
    time: i64,
    json: String,
}

impl NotificationParser {
    pub fn feed(&mut self, line: &str) -> Option<QuestEvent> {
        if let Some(time) = parse_header_time(line) {
            // Uma linha nova do log encerra qualquer bloco que tenha ficado incompleto.
            self.pending = line
                .contains("Got notification | ChatMessageReceived")
                .then(|| Pending { time, json: String::new() });
            return None;
        }

        let pending = self.pending.as_mut()?;
        if pending.json.is_empty() && !line.trim_start().starts_with('{') {
            return None; // linhas antes do JSON
        }
        pending.json.push_str(line);
        pending.json.push('\n');
        if pending.json.len() > MAX_JSON_BYTES {
            self.pending = None;
            return None;
        }
        if !line.trim_end().ends_with('}') {
            return None;
        }
        let json: Value = serde_json::from_str(&pending.json).ok()?; // ainda incompleto
        let time = pending.time;
        self.pending = None;
        quest_event_from_json(&json, time)
    }
}

pub fn parse_notifications(text: &str) -> Vec<QuestEvent> {
    let mut parser = NotificationParser::default();
    text.lines().filter_map(|l| parser.feed(l)).collect()
}

/// Perfil selecionado numa linha do application log.
pub fn parse_profile_line(line: &str) -> Option<String> {
    PROFILE_RE.captures(line).map(|c| c[1].to_string())
}

pub fn parse_session_mode(line: &str) -> Option<String> {
    SESSION_MODE_RE.captures(line).map(|c| c[1].to_string())
}

/// Arquivos da pasta cujo nome contém `kind` e termina em .log, em ordem de nome.
fn logs_of_kind(folder: &Path, kind: &str) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(folder)
        .map(|it| {
            it.filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| {
                    let name = p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_lowercase())
                        .unwrap_or_default();
                    name.contains(kind) && name.ends_with(".log")
                })
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    files
}

/// O notifications log mais recente da pasta, se já existir.
pub fn notifications_log(folder: &Path) -> Option<PathBuf> {
    logs_of_kind(folder, "notifications").pop()
}

/// Último perfil (e modo) selecionado no começo do application log da pasta.
fn folder_profile(folder: &Path) -> (Option<String>, Option<String>) {
    let mut profile = None;
    let mut mode = None;
    for path in logs_of_kind(folder, "application").into_iter().take(1) {
        let mut text = String::new();
        let mut bytes = Vec::new();
        if let Ok(file) = File::open(&path) {
            let _ = file.take(PROFILE_SCAN_BYTES).read_to_end(&mut bytes);
            text = String::from_utf8_lossy(&bytes).into_owned();
        }
        for line in text.lines() {
            if let Some(m) = parse_session_mode(line) {
                mode = Some(m);
            }
            if let Some(p) = parse_profile_line(line) {
                profile = Some(p);
            }
        }
    }
    (profile, mode)
}

/// Lê todas as pastas de log e devolve os eventos do perfil mais recente.
pub fn scan_history(folders: &[PathBuf]) -> QuestHistory {
    struct Folder {
        profile: Option<String>,
        mode: Option<String>,
        events: Vec<QuestEvent>,
    }

    let scanned: Vec<Folder> = folders
        .iter()
        .map(|folder| {
            let events: Vec<QuestEvent> = logs_of_kind(folder, "notifications")
                .iter()
                .filter_map(|p| fs::read(p).ok())
                .flat_map(|bytes| parse_notifications(&String::from_utf8_lossy(&bytes)))
                .collect();
            let (profile, mode) = folder_profile(folder);
            Folder { profile, mode, events }
        })
        .collect();

    let current = scanned.iter().rev().find(|f| f.profile.is_some());
    let profile_id = current.and_then(|f| f.profile.clone());
    let session_mode = current.and_then(|f| f.mode.clone());

    let mut history = QuestHistory {
        profile_id: profile_id.clone(),
        session_mode,
        scanned_folders: scanned.len(),
        ..Default::default()
    };
    // Pastas sem perfil identificado só contam quando nenhum perfil foi encontrado.
    let events = scanned
        .into_iter()
        .filter(|f| profile_id.is_none() || f.profile == profile_id)
        .flat_map(|f| f.events);
    history.merge(events);
    history
}

/// Relê o histórico em segundo plano e avisa o frontend (`quest-history-changed`).
pub fn spawn_scan(app: AppHandle, state: SharedState, logs_dir: PathBuf) {
    let generation = state.quest_scan_generation.fetch_add(1, Ordering::SeqCst) + 1;
    lock(&state.quests).scanning = true;
    let _ = app.emit("quest-history-changed", ());
    thread::spawn(move || {
        let folders = crate::game_logs::log_folders(&logs_dir);
        let mut scanned = scan_history(&folders);
        if state.quest_scan_generation.load(Ordering::SeqCst) != generation {
            return; // uma leitura mais nova já foi pedida
        }
        {
            let mut quests = lock(&state.quests);
            // Eventos ao vivo que chegaram durante a leitura continuam lá.
            if quests.profile_id.is_none() || quests.profile_id == scanned.profile_id {
                let live = std::mem::take(&mut quests.events);
                scanned.merge(live);
            }
            *quests = scanned;
        }
        println!(
            "Missões: {} eventos em {} pastas de log",
            lock(&state.quests).events.len(),
            folders.len()
        );
        let _ = app.emit("quest-history-changed", ());
    });
}

/// Guarda um evento lido ao vivo; avisa o frontend se for novo.
pub fn record_live(app: &AppHandle, state: &SharedState, event: QuestEvent) {
    let fresh = lock(&state.quests).merge([event]);
    for e in fresh {
        let _ = app.emit("quest-event", e);
    }
}

/// Perfil visto ao vivo no application log. Se mudou (outra conta, ou PvP ↔ PvE), relê tudo.
pub fn note_profile(
    app: &AppHandle,
    state: &SharedState,
    logs_dir: &Path,
    profile: String,
    mode: Option<String>,
) {
    let changed = {
        let mut quests = lock(&state.quests);
        let changed = quests.profile_id.as_ref().is_some_and(|p| *p != profile);
        if quests.profile_id.is_none() {
            quests.profile_id = Some(profile);
            if mode.is_some() {
                quests.session_mode = mode;
            }
        }
        changed
    };
    if changed {
        spawn_scan(app.clone(), state.clone(), logs_dir.to_path_buf());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AQUARIUS: &str = "59689fbd86f7740d137ebfc4";
    const DEBUT: &str = "5936d90786f7742b1420ba5b";

    fn message(time: &str, kind: i64, template: &str) -> String {
        format!(
            "{time}|0.16.0.2.34510|Info|push-notifications|Got notification | ChatMessageReceived\n\
             {{\n  \"type\": \"new_message\",\n  \"eventId\": \"abc\",\n  \"message\": {{\n    \"_id\": \"x\",\n    \"type\": {kind},\n    \"dt\": 1736539397,\n    \"hasRewards\": false,\n    \"templateId\": \"{template}\",\n    \"systemData\": {{}}\n  }}\n}}\n"
        )
    }

    #[test]
    fn reads_header_times_with_and_without_offset() {
        assert_eq!(
            parse_header_time("2025-01-10 21:03:17.512 +01:00|0.16|Info|x|y"),
            Some(1_736_539_397_512)
        );
        assert!(parse_header_time("2025-01-10 21:03:17.512|0.16|Info|x|y").is_some());
        assert_eq!(parse_header_time("  \"type\": 10,"), None);
    }

    #[test]
    fn parses_task_messages_and_ignores_the_rest() {
        let log = [
            message("2025-01-10 21:03:17.512 +01:00", 10, &format!("{AQUARIUS} description")),
            // Mensagem de jogador e venda no flea: não são missões.
            message("2025-01-10 21:04:00.000 +01:00", 1, "hello"),
            message("2025-01-10 21:05:00.000 +01:00", 4, "5bdabfb886f7743e152e867e 0"),
            "2025-01-10 21:05:30.000 +01:00|0.16|Info|push-notifications|Got notification | UserMatchOver\n{\n  \"type\": \"userMatchOver\"\n}\n".to_string(),
            message("2025-01-10 22:10:00.000 +01:00", 12, &format!("{AQUARIUS} successMessageText")),
            message("2025-01-10 22:11:00.000 +01:00", 11, &format!("{DEBUT} failMessageText")),
        ]
        .concat();
        let events = parse_notifications(&log);
        assert_eq!(
            events.iter().map(|e| (e.quest_id.as_str(), e.status)).collect::<Vec<_>>(),
            vec![
                (AQUARIUS, QuestStatus::Started),
                (AQUARIUS, QuestStatus::Finished),
                (DEBUT, QuestStatus::Failed),
            ]
        );
        assert_eq!(events[0].time, 1_736_539_397_512);
    }

    #[test]
    fn handles_one_line_json_and_cut_blocks() {
        let one_line = format!(
            "2025-01-10 21:03:17.512 +01:00|0.16|Info|push-notifications|Got notification | ChatMessageReceived\n{{\"message\": {{\"type\": 10, \"templateId\": \"{DEBUT} description\"}}}}\n"
        );
        assert_eq!(parse_notifications(&one_line).len(), 1);

        // Bloco cortado (jogo fechado no meio): a linha seguinte do log descarta-o.
        let cut = format!(
            "2025-01-10 21:03:17.512 +01:00|0.16|Info|push-notifications|Got notification | ChatMessageReceived\n{{\n  \"message\": {{\n{}",
            message("2025-01-10 21:04:00.000 +01:00", 10, &format!("{AQUARIUS} description"))
        );
        let events = parse_notifications(&cut);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].quest_id, AQUARIUS);
    }

    #[test]
    fn reads_profile_and_session_lines() {
        assert_eq!(
            parse_profile_line("2025-01-10 21:00:00.000 +01:00|0.16.0.2.34510|Info|application|SelectProfile ProfileId:63a1b2c3d4e5f60718293a4b AccountId:1234567"),
            Some("63a1b2c3d4e5f60718293a4b".to_string())
        );
        assert_eq!(
            parse_session_mode("2025-01-10 21:00:00.000 +01:00|0.16.0.2.34510|Info|application|Session mode: Pve"),
            Some("Pve".to_string())
        );
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tarkov-overlay-quests-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_folder(logs: &Path, name: &str, profile: &str, mode: &str, notifications: &str) -> PathBuf {
        let folder = logs.join(name);
        fs::create_dir_all(&folder).unwrap();
        fs::write(
            folder.join(format!("{name} application_000.log")),
            format!(
                "2025-01-10 21:00:00.000 +01:00|0.16|Info|application|Session mode: {mode}\n\
                 2025-01-10 21:00:01.000 +01:00|0.16|Info|application|SelectProfile ProfileId:{profile} AccountId:1\n"
            ),
        )
        .unwrap();
        fs::write(folder.join(format!("{name} notifications_000.log")), notifications).unwrap();
        folder
    }

    #[test]
    fn keeps_only_the_latest_profile() {
        let logs = temp_dir("profiles");
        let pvp = "aaaaaaaaaaaaaaaaaaaaaaaa";
        let pve = "bbbbbbbbbbbbbbbbbbbbbbbb";
        let folders = vec![
            write_folder(&logs, "log_2025.01.09_20-00-00_0.16", pvp, "Regular",
                &message("2025-01-09 20:30:00.000 +01:00", 10, &format!("{DEBUT} description"))),
            write_folder(&logs, "log_2025.01.10_20-00-00_0.16", pve, "Pve",
                &message("2025-01-10 20:30:00.000 +01:00", 10, &format!("{AQUARIUS} description"))),
            write_folder(&logs, "log_2025.01.11_20-00-00_0.16", pvp, "Regular",
                &message("2025-01-11 20:30:00.000 +01:00", 12, &format!("{DEBUT} successMessageText"))),
        ];
        let history = scan_history(&folders);
        assert_eq!(history.profile_id.as_deref(), Some(pvp));
        assert_eq!(history.session_mode.as_deref(), Some("Regular"));
        assert_eq!(history.scanned_folders, 3);
        assert_eq!(
            history.events.iter().map(|e| (e.quest_id.as_str(), e.status)).collect::<Vec<_>>(),
            vec![(DEBUT, QuestStatus::Started), (DEBUT, QuestStatus::Finished)]
        );
        fs::remove_dir_all(&logs).unwrap();
    }

    #[test]
    fn merge_skips_duplicates() {
        let event = QuestEvent { quest_id: DEBUT.into(), status: QuestStatus::Started, time: 5 };
        let mut history = QuestHistory::default();
        assert_eq!(history.merge([event.clone()]).len(), 1);
        assert!(history.merge([event]).is_empty());
        assert_eq!(history.events.len(), 1);
    }
}
