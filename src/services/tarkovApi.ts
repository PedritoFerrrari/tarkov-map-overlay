import { invoke } from "@tauri-apps/api/core";
import {
  ExtractFaction,
  MapExtract,
  MapInfo,
  TaskInfo,
  TaskObjective,
  TaskObjectiveCoord,
} from "../types";

export interface TarkovDataPayload {
  maps: MapInfo[];
  tasks: TaskInfo[];
  /** Extrações e transições por chave de mapa ("customs", "labs"...). */
  extracts: Record<string, MapExtract[]>;
  /** network = baixado agora; cache = última cópia salva (sem internet); fallback = nada. */
  source: "network" | "cache" | "fallback";
  /** Quando os dados foram baixados (segundos Unix). */
  fetchedAt?: number;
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

// IDs de mapa da BSG, conferidos com a API do tarkov.dev (json.tarkov.dev/regular/maps).
const BSG_MAP_ID_TO_NORM: Record<string, string> = {
  "56f40101d2720b2a4d8b45d6": "customs",
  "5704e3c2d2720bac5b8b4567": "woods",
  "5714dbc024597771384a510d": "interchange",
  "5704e5fad2720bc05b8b4567": "reserve",
  "5704e554d2720bac5b8b456e": "shoreline",
  "5704e4dad2720bb55b8b4567": "lighthouse",
  "5714dc692459777137212e12": "streets-of-tarkov",
  "653e6760052c01c1c805532f": "ground-zero",
  "65b8d6f5cdde2479cb2a3125": "ground-zero",
  "55f2d3fd4bdc2d5f408b4567": "factory",
  "59fc81d786f774390775787e": "factory",
  "5b0fc42d86f7744a585f9105": "labs",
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
      optional: obj.optional === true,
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
        `${traderRaw.trim()} Nickname`,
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

const EXTRACT_FACTIONS: ExtractFaction[] = ["pmc", "scav", "shared"];

/**
 * Extrações (e transições para outros mapas) de cada mapa. As variantes (Factory noturno,
 * Ground Zero 21+...) têm as mesmas saídas, então fica a do mapa principal.
 */
export function normalizeExtracts(
  rawMaps: unknown,
  mapsDict: Record<string, string>
): Record<string, MapExtract[]> {
  const lower = buildLowerDict(mapsDict);
  const translate = (key: unknown) =>
    typeof key === "string"
      ? lookupDict(mapsDict, lower, [key]) ?? key
      : "";

  const entries = collectionToEntries(rawMaps).map(([key, map]) => {
    const id = typeof map.id === "string" ? map.id : key;
    const mapKey = BSG_MAP_ID_TO_NORM[id.toLowerCase()];
    const norm = typeof map.normalizedName === "string" ? map.normalizedName : "";
    const primary = norm === mapKey || (mapKey === "labs" && norm === "the-lab");
    return { mapKey, map, primary };
  });
  // Mapas principais primeiro, para as variantes só preencherem o que faltar.
  entries.sort((a, b) => Number(b.primary) - Number(a.primary));

  const result: Record<string, MapExtract[]> = {};
  for (const { mapKey, map } of entries) {
    if (!mapKey || result[mapKey]) continue;
    const list: MapExtract[] = [];
    // A mesma saída pode vir duas vezes com o mesmo id (ex.: Gate 3 do Factory, PMC e Scav).
    const seen = new Set<string>();
    const uniqueId = (base: string) => {
      let id = base;
      for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
      seen.add(id);
      return id;
    };

    for (const e of Array.isArray(map.extracts) ? map.extracts : []) {
      if (!isRecord(e)) continue;
      const pos = normalizeCoord(e.position);
      if (!pos) continue;
      const faction = EXTRACT_FACTIONS.find((f) => f === e.faction) ?? "shared";
      list.push({
        id: uniqueId(`${faction}-${String(e.id ?? list.length)}`),
        name: translate(e.name),
        faction,
        x: pos.x,
        y: pos.y ?? 0,
        z: pos.z,
      });
    }

    for (const t of Array.isArray(map.transits) ? map.transits : []) {
      if (!isRecord(t)) continue;
      const pos = normalizeCoord(t.position);
      if (!pos) continue;
      let name = translate(t.description);
      // Transits novos às vezes vêm sem tradução ("tr_woods_eol_01_DESC"): usa o destino.
      if (/^tr_\w+_desc$/i.test(name) && typeof t.map === "string") {
        const dest = translate(`${t.map} Name`);
        name = dest && dest !== `${t.map} Name` ? `Transit to ${dest}` : "Transit";
      }
      list.push({
        id: uniqueId(`transit-${String(t.id ?? list.length)}`),
        name,
        faction: "transit",
        x: pos.x,
        y: pos.y ?? 0,
        z: pos.z,
      });
    }

    result[mapKey] = list;
  }
  return result;
}

export async function fetchTarkovData(): Promise<TarkovDataPayload> {
  try {
    const raw = await invoke<unknown>("fetch_tarkov_data");
    const root = unwrapData(raw);
    if (!isRecord(root)) {
      return {
        maps: KNOWN_MAPS,
        tasks: [],
        extracts: {},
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
      extracts: normalizeExtracts(root.maps, mapsDict),
      source: root.source === "cache" ? "cache" : "network",
      fetchedAt: typeof root.fetchedAt === "number" ? root.fetchedAt : undefined,
      error: typeof root.error === "string" ? root.error : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      maps: KNOWN_MAPS,
      tasks: [],
      extracts: {},
      source: "fallback",
      error: msg,
    };
  }
}