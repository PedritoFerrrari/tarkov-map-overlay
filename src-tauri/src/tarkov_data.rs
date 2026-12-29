//! Dados de mapas (extrações) e missões do tarkov.dev, a partir da API JSON
//! (json.tarkov.dev; a antiga API GraphQL foi desligada).
//!
//! Os campos de nome vêm como chaves de tradução (ex.: "ex_customs_scav_gasstation"); os
//! dicionários `*_en` vão junto para o frontend resolver. Só os campos usados pelo app são
//! mantidos, e o resultado fica em cache para o overlay funcionar sem internet.

use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const API_BASE: &str = "https://json.tarkov.dev/regular/";
const CACHE_FILE: &str = "tarkov_data.json";

/// Copia só as chaves pedidas que existirem.
fn pick(value: &Value, keys: &[&str]) -> Value {
    let mut out = Map::new();
    if let Some(obj) = value.as_object() {
        for key in keys {
            if let Some(v) = obj.get(*key) {
                out.insert((*key).to_string(), v.clone());
            }
        }
    }
    Value::Object(out)
}

fn map_values(value: &Value, f: impl Fn(&Value) -> Value) -> Value {
    match value {
        Value::Object(obj) => Value::Object(obj.iter().map(|(k, v)| (k.clone(), f(v))).collect()),
        Value::Array(arr) => Value::Array(arr.iter().map(&f).collect()),
        _ => Value::Null,
    }
}

fn data(response: &Value) -> &Value {
    response.get("data").unwrap_or(response)
}

pub fn slim_maps(response: &Value) -> Value {
    map_values(&data(response)["maps"], |m| {
        let mut out = pick(m, &["id", "name", "normalizedName", "nameId"]);
        out["extracts"] = map_values(&m["extracts"], |e| pick(e, &["id", "name", "faction", "position"]));
        out["transits"] = map_values(&m["transits"], |t| pick(t, &["id", "description", "map", "position"]));
        out
    })
}

pub fn slim_tasks(response: &Value) -> Value {
    map_values(&data(response)["tasks"], |t| {
        let mut out = pick(t, &["id", "name", "trader", "map", "wikiLink"]);
        out["objectives"] = map_values(&t["objectives"], |o| {
            let mut obj = pick(o, &["id", "description", "type", "optional", "maps", "possibleLocations"]);
            if o.get("zones").is_some() {
                obj["zones"] = map_values(&o["zones"], |z| pick(z, &["map", "position", "outline"]));
            }
            obj
        });
        out
    })
}

async fn get_json(client: reqwest::Client, path: &'static str) -> Result<Value, String> {
    let url = format!("{API_BASE}{path}");
    let response = client
        .get(&url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("{url}: {e}"))?;
    response.json::<Value>().await.map_err(|e| format!("{url}: {e}"))
}

async fn download() -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .user_agent("tarkov-overlay")
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    let paths = ["maps", "maps_en", "tasks", "tasks_en", "traders_en"];
    let handles = paths.map(|p| tauri::async_runtime::spawn(get_json(client.clone(), p)));
    let mut results = Vec::with_capacity(handles.len());
    for handle in handles {
        results.push(handle.await.map_err(|e| e.to_string())??);
    }
    let [maps, maps_en, tasks, tasks_en, traders_en] =
        <[Value; 5]>::try_from(results).map_err(|_| "resposta incompleta".to_string())?;

    let fetched_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(json!({
        "maps": slim_maps(&maps),
        "maps_en": data(&maps_en),
        "tasks": slim_tasks(&tasks),
        "tasks_en": data(&tasks_en),
        "traders_en": data(&traders_en),
        "fetchedAt": fetched_at,
    }))
}

fn cache_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join(CACHE_FILE))
}

#[tauri::command]
pub async fn fetch_tarkov_data(app: AppHandle) -> Result<Value, String> {
    match download().await {
        Ok(mut payload) => {
            if let Some(path) = cache_path(&app) {
                let saved = path
                    .parent()
                    .map(fs::create_dir_all)
                    .unwrap_or(Ok(()))
                    .and_then(|_| fs::write(&path, payload.to_string()));
                if let Err(e) = saved {
                    eprintln!("Não foi possível gravar o cache {}: {e}", path.display());
                }
            }
            payload["source"] = json!("network");
            Ok(payload)
        }
        Err(err) => {
            eprintln!("Falha ao baixar dados do tarkov.dev: {err}");
            let cached = cache_path(&app)
                .and_then(|p| fs::read_to_string(p).ok())
                .and_then(|text| serde_json::from_str::<Value>(&text).ok());
            match cached {
                Some(mut payload) => {
                    payload["source"] = json!("cache");
                    payload["error"] = json!(err);
                    Ok(payload)
                }
                None => Err(err),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Usa a rede: `cargo test -- --ignored`. Com TARKOV_DATA_OUT=arquivo grava o payload.
    #[test]
    #[ignore]
    fn downloads_live_data() {
        let payload = tauri::async_runtime::block_on(download()).expect("download");
        let maps = payload["maps"].as_object().expect("maps");
        let customs = maps.values().find(|m| m["normalizedName"] == "customs").expect("customs");
        assert!(customs["extracts"].as_array().is_some_and(|e| e.len() > 10));
        assert!(payload["tasks"].as_object().is_some_and(|t| t.len() > 100));
        assert!(payload["maps_en"].as_object().is_some_and(|d| !d.is_empty()));
        if let Ok(out) = std::env::var("TARKOV_DATA_OUT") {
            fs::write(out, payload.to_string()).unwrap();
        }
    }

    #[test]
    fn keeps_only_the_fields_the_app_uses() {
        let maps = json!({ "data": { "maps": { "m1": {
            "id": "m1", "name": "m1 Name", "normalizedName": "customs", "nameId": "bigmap",
            "lootLoose": [1, 2, 3],
            "extracts": [{ "id": "e1", "name": "ex_a", "faction": "pmc", "position": { "x": 1, "y": 2, "z": 3 }, "outline": [] }],
            "transits": [{ "id": "t1", "description": "tr_a", "map": "m2", "position": { "x": 4, "y": 5, "z": 6 }, "top": 1 }]
        } } } });
        let slim = slim_maps(&maps);
        assert_eq!(slim["m1"]["nameId"], "bigmap");
        assert!(slim["m1"].get("lootLoose").is_none());
        assert_eq!(slim["m1"]["extracts"][0], json!({ "id": "e1", "name": "ex_a", "faction": "pmc", "position": { "x": 1, "y": 2, "z": 3 } }));
        assert_eq!(slim["m1"]["transits"][0]["map"], "m2");

        let tasks = json!({ "data": { "tasks": { "t1": {
            "id": "t1", "name": "t1 name", "trader": "tr", "map": null, "experience": 100,
            "objectives": [{ "id": "o1", "description": "o1", "type": "visit", "items": [1],
                "zones": [{ "id": "z", "map": "m1", "position": { "x": 1, "y": 0, "z": 2 }, "outline": [], "top": 3 }] }]
        } } } });
        let slim = slim_tasks(&tasks);
        assert!(slim["t1"].get("experience").is_none());
        assert!(slim["t1"]["objectives"][0].get("items").is_none());
        assert_eq!(slim["t1"]["objectives"][0]["zones"][0], json!({ "map": "m1", "position": { "x": 1, "y": 0, "z": 2 }, "outline": [] }));
    }
}
