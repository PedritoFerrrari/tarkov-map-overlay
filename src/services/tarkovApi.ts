import { invoke } from "@tauri-apps/api/core";
import {
  MapInfo,
  TaskInfo,
  TaskObjective,
  TaskObjectiveCoord,
} from "../types";

export interface TarkovDataPayload {
  maps: MapInfo[];
  tasks: TaskInfo[];
  source: "rust" | "fallback";
  error?: string;
}

const KNOWN_MAPS: MapInfo[] = [
  { name: "Customs", normalizedName: "customs" },
  { name: "Woods", normalizedName: "woods" },
  { name: "Interchange", normalizedName: "interchange" },
  { name: "Reserve", normalizedName: "reserve" },
  { name: "Shoreline", normalizedName: "shoreline" },
  { name: "Lighthouse", normalizedName: "lighthouse" },
  { name: "Streets of Tarkov", normalizedName: "streets-of-tarkov" },
  { name: "Ground Zero", normalizedName: "ground-zero" },
  { name: "Factory", normalizedName: "factory" },
  { name: "Labs", normalizedName: "labs" },
];

const BSG_MAP_ID_TO_NORM: Record<string, string> = {
  "55f2d3fd4bdc2dd4048b4561": "customs",
  "56f40101d2720b2a4d8b45d6": "woods",
  "5714dbc024597771384a510d": "interchange",
  "5704cf61d2720bac5b8b4567": "reserve",
  "5704cfbe2d77716b6268b4567": "shoreline",
  "5704e554d2720bac5b8b456e": "lighthouse",
  "5714dc342459777137212e12": "streets-of-tarkov",
  "65b8d6f5c4175c71770c76e8": "ground-zero",
  "559472764bdc2d8a408b457d": "factory",
  "566abbc64bdc2d92178b4576": "labs",
};

const KNOWN_MAP_KEYS = new Set(
  KNOWN_MAPS.flatMap((m) => [
    m.normalizedName?.toLowerCase() ?? "",
    m.name.toLowerCase().replace(/[^a-z0-9]/g, ""),
  ])
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function unwrapData(raw: unknown): unknown {
  let current = raw;
  for (let i = 0; i < 4; i += 1) {
    if (isRecord(current) && "data" in current) {
      current = current.data;
    } else {
      break;
    }
  }
  return current;
}

function unwrapTasksCollection(raw: unknown): unknown {
  const unwrapped = unwrapData(raw);
  if (isRecord(unwrapped) && "tasks" in unwrapped) {
    return unwrapData(unwrapped.tasks);
  }
  return unwrapped;
}

function collectionToEntries(
  raw: unknown
): Array<[string, Record<string, unknown>]> {
  const unwrapped = unwrapData(raw);
  if (Array.isArray(unwrapped)) {
    return unwrapped
      .map((item, idx) =>
        isRecord(item)
          ? ([String(item.id ?? idx), item] as [
              string,
              Record<string, unknown>,
            ])
          : null
      )
      .filter((e): e is [string, Record<string, unknown>] => e !== null);
  }
  if (isRecord(unwrapped)) {
    return Object.entries(unwrapped).filter(
      (entry): entry is [string, Record<string, unknown>] => isRecord(entry[1])
    );
  }
  return [];
}

function asStringDictionary(raw: unknown): Record<string, string> {
  const unwrapped = unwrapData(raw);
  if (!isRecord(unwrapped)) return {};

  const dict: Record<string, string> = {};
  for (const [k, v] of Object.entries(unwrapped)) {
    if (typeof v === "string") {
      dict[k] = v;
    } else if (isRecord(v)) {
      const candidate = v.name ?? v.title ?? v.label ?? v.description;
      if (typeof candidate === "string" && candidate.trim()) {
        dict[k] = candidate.trim();
      }
    }
  }
  return dict;
}

function pickDictionary(
  root: Record<string, unknown>,
  keys: string[]
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const key of keys) {
    Object.assign(merged, asStringDictionary(root[key]));
  }

  const locales = isRecord(root.locales) ? root.locales : null;
  if (locales) {
    const enLocale = isRecord(locales.en) ? locales.en : locales;
    for (const key of keys) {
      const base = key.replace(/_en$/i, "");
      Object.assign(
        merged,
        asStringDictionary(enLocale[key]),
        asStringDictionary(enLocale[base])
      );
    }
  }

  return merged;
}

function buildLowerDict(dict: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(dict)) {
    if (typeof v === "string" && v.trim()) {
      map.set(k.toLowerCase(), v.trim());
    }
  }
  return map;
}

function lookupDict(
  dict: Record<string, string>,
  lowerMap: Map<string, string>,
  candidates: string[]
): string | undefined {
  for (const key of candidates) {
    const val = dict[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  for (const key of candidates) {
    const val = lowerMap.get(key.toLowerCase());
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

function looksLikeRawLocaleKey(value: string): boolean {
  const trimmed = value.trim();
  return (
    /^[a-f0-9]{16,}\s+(name|description|shortName)$/i.test(trimmed) ||
    /^[a-f0-9]{24}$/i.test(trimmed)
  );
}

function resolveMapNormFromValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  if (BSG_MAP_ID_TO_NORM[trimmed]) {
    return BSG_MAP_ID_TO_NORM[trimmed];
  }
  const key = normalizeKey(trimmed);
  if (KNOWN_MAP_KEYS.has(key)) {
    const found = KNOWN_MAPS.find(
      (m) =>
        normalizeKey(m.normalizedName ?? m.name) === key ||
        normalizeKey(m.name) === key
    );
    return found?.normalizedName ?? key;
  }
  return undefined;
}

function isRealMapEntry(key: string, obj: Record<string, unknown>): boolean {
  const rawNorm =
    typeof obj.normalizedName === "string" ? obj.normalizedName : "";
  const rawName = typeof obj.name === "string" ? obj.name : "";
  const rawId = typeof obj.id === "string" ? obj.id : "";

  if (
    normalizeKey(key).includes("report") ||
    normalizeKey(rawName).includes("report")
  ) {
    return false;
  }

  return Boolean(
    resolveMapNormFromValue(rawNorm) ||
      resolveMapNormFromValue(rawName) ||
      resolveMapNormFromValue(rawId) ||
      resolveMapNormFromValue(key)
  );
}

function normalizeMapObject(
  key: string,
  raw: unknown,
  mapsDict: Record<string, string>,
  mapsLower: Map<string, string>
): MapInfo | null {
  if (typeof raw === "string") {
    const norm = resolveMapNormFromValue(raw);
    if (!norm) return null;
    const known = KNOWN_MAPS.find((m) => m.normalizedName === norm);
    const dictName = lookupDict(mapsDict, mapsLower, [
      raw,
      `${raw} Name`,
      `${raw} name`,
    ]);
    return (
      known ?? {
        name: dictName && !looksLikeRawLocaleKey(dictName) ? dictName : norm,
        normalizedName: norm,
      }
    );
  }

  if (!isRecord(raw)) return null;
  if (!isRealMapEntry(key, raw)) return null;

  const norm =
    resolveMapNormFromValue(raw.normalizedName) ??
    resolveMapNormFromValue(raw.id) ??
    resolveMapNormFromValue(key) ??
    resolveMapNormFromValue(raw.name) ??
    normalizeKey(key);

  const known = KNOWN_MAPS.find((m) => m.normalizedName === norm);
  const dictName = lookupDict(mapsDict, mapsLower, [
    key,
    `${key} Name`,
    `${key} name`,
    typeof raw.id === "string" ? raw.id : "",
    typeof raw.name === "string" ? raw.name : "",
  ]);

  const resolvedName =
    known?.name ??
    (dictName && !looksLikeRawLocaleKey(dictName)
      ? dictName
      : typeof raw.name === "string" &&
          raw.name.trim() &&
          !looksLikeRawLocaleKey(raw.name)
        ? raw.name.trim()
        : norm);

  return {
    name: resolvedName,
    normalizedName: norm,
  };
}

function normalizeCoord(raw: unknown): TaskObjectiveCoord | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.x !== "number" || typeof raw.z !== "number") return null;
  return {
    x: raw.x,
    y: typeof raw.y === "number" ? raw.y : undefined,
    z: raw.z,
  };
}

function computeOutlineCentroid(raw: unknown): TaskObjectiveCoord | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const coords = raw
    .map(normalizeCoord)
    .filter((c): c is TaskObjectiveCoord => c !== null);
  if (coords.length === 0) return null;
  const sum = coords.reduce(
    (acc, c) => ({ x: acc.x + c.x, z: acc.z + c.z }),
    { x: 0, z: 0 }
  );
  return { x: sum.x / coords.length, z: sum.z / coords.length };
}

function resolveLocale(
  value: unknown,
  dict: Record<string, string>,
  lowerMap: Map<string, string>,
  id: string,
  suffix: "Name" | "Description"
): string | undefined {
  const candidates: string[] = [];
  if (typeof value === "string" && value.trim()) {
    candidates.push(value.trim());
  }
  candidates.push(`${id} ${suffix}`, `${id} ${suffix.toLowerCase()}`, id);

  const resolved = lookupDict(dict, lowerMap, candidates);
  if (resolved) return resolved;

  if (
    typeof value === "string" &&
    value.trim() &&
    !looksLikeRawLocaleKey(value)
  ) {
    return value.trim();
  }
  return undefined;
}

function normalizeObjectives(
  raw: unknown,
  tasksDict: Record<string, string>,
  tasksLower: Map<string, string>,
  mapsDict: Record<string, string>,
  mapsLower: Map<string, string>
): TaskObjective[] {
  return collectionToEntries(raw).map(([objId, obj]) => {
    const id = typeof obj.id === "string" ? obj.id : objId;

    const maps = Array.isArray(obj.maps)
      ? obj.maps
          .map((m, idx) =>
            normalizeMapObject(String(idx), m, mapsDict, mapsLower)
          )
          .filter((m): m is MapInfo => m !== null)
      : undefined;

    const zones = Array.isArray(obj.zones)
      ? obj.zones.filter(isRecord).map((z) => ({
          map:
            normalizeMapObject(
              "zone",
              z.map ?? z.mapId,
              mapsDict,
              mapsLower
            ) ?? undefined,
          position:
            normalizeCoord(z.position) ??
            computeOutlineCentroid(z.outline) ??
            undefined,
          outline: Array.isArray(z.outline)
            ? z.outline
                .map(normalizeCoord)
                .filter((c): c is TaskObjectiveCoord => c !== null)
            : undefined,
        }))
      : undefined;

    const possibleLocations = Array.isArray(obj.possibleLocations)
      ? obj.possibleLocations.filter(isRecord).map((l) => ({
          map:
            normalizeMapObject("loc", l.map ?? l.mapId, mapsDict, mapsLower) ??
            undefined,
          positions: Array.isArray(l.positions)
            ? l.positions
                .map(normalizeCoord)
                .filter((c): c is TaskObjectiveCoord => c !== null)
            : undefined,
        }))
      : undefined;

    const description =
      resolveLocale(
        obj.description,
        tasksDict,
        tasksLower,
        id,
        "Description"
      ) ??
      (typeof obj.type === "string" && obj.type.trim()
        ? obj.type.trim()
        : `Objetivo ${id.slice(0, 8)}`);

    return {
      id,
      description,
      type: typeof obj.type === "string" ? obj.type : undefined,
      maps,
      zones,
      possibleLocations,
    };
  });
}

function normalizeTasks(
  raw: unknown,
  tasksDict: Record<string, string>,
  tradersDict: Record<string, string>,
  mapsDict: Record<string, string>
): TaskInfo[] {
  const collection = unwrapTasksCollection(raw);
  const entries = collectionToEntries(collection);
  const tasksLower = buildLowerDict(tasksDict);
  const tradersLower = buildLowerDict(tradersDict);
  const mapsLower = buildLowerDict(mapsDict);

  return entries.map(([taskId, task]) => {
    const id = typeof task.id === "string" ? task.id : taskId;
    const traderObj = isRecord(task.trader) ? task.trader : null;
    const traderRaw = traderObj ? traderObj.name ?? traderObj.id : task.trader;

    let traderName: string | undefined;
    if (typeof traderRaw === "string" && traderRaw.trim()) {
      const resolvedTrader = lookupDict(tradersDict, tradersLower, [
        traderRaw.trim(),
        `${traderRaw.trim()} Name`,
        `${traderRaw.trim()} name`,
      ]);
      traderName =
        resolvedTrader ??
        (!looksLikeRawLocaleKey(traderRaw) ? traderRaw.trim() : undefined);
    }

    const mapRaw = task.map ?? task.mapId;
    const mapInfo = normalizeMapObject("taskMap", mapRaw, mapsDict, mapsLower);

    const name =
      resolveLocale(task.name, tasksDict, tasksLower, id, "Name") ??
      (typeof task.title === "string" &&
      task.title.trim() &&
      !looksLikeRawLocaleKey(task.title)
        ? task.title.trim()
        : `Missão ${id.slice(0, 8)}`);

    return {
      id,
      name,
      trader: traderName ? { name: traderName } : undefined,
      map: mapInfo,
      objectives: normalizeObjectives(
        task.objectives,
        tasksDict,
        tasksLower,
        mapsDict,
        mapsLower
      ),
    };
  });
}

export async function fetchTarkovData(): Promise<TarkovDataPayload> {
  try {
    const raw = await invoke<unknown>("fetch_tarkov_data");
    const root = unwrapData(raw);
    if (!isRecord(root)) {
      return {
        maps: KNOWN_MAPS,
        tasks: [],
        source: "fallback",
        error: "Payload inválido retornado pelo Rust",
      };
    }

    const tasksDict = pickDictionary(root, ["tasks_en", "tasksLocale"]);
    const tradersDict = pickDictionary(root, ["traders_en", "tradersLocale"]);
    const mapsDict = pickDictionary(root, ["maps_en", "mapsLocale"]);
    const mapsLower = buildLowerDict(mapsDict);

    const parsedMaps = collectionToEntries(root.maps)
      .map(([key, value]) =>
        normalizeMapObject(key, value, mapsDict, mapsLower)
      )
      .filter((m): m is MapInfo => m !== null);

    const dedupedMaps = Array.from(
      new Map(
        parsedMaps.map((m) => [normalizeKey(m.normalizedName ?? m.name), m])
      ).values()
    );

    const tasks = normalizeTasks(root.tasks, tasksDict, tradersDict, mapsDict);

    return {
      maps: dedupedMaps.length > 0 ? dedupedMaps : KNOWN_MAPS,
      tasks,
      source: "rust",
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      maps: KNOWN_MAPS,
      tasks: [],
      source: "fallback",
      error: msg,
    };
  }
}