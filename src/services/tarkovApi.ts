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
}

const TARKOV_GRAPHQL_URL = "https://api.tarkov.dev/graphql";

const FALLBACK_MAPS: MapInfo[] = [
  { name: "Customs", normalizedName: "customs" },
  { name: "Woods", normalizedName: "woods" },
  { name: "Interchange", normalizedName: "interchange" },
  { name: "Reserve", normalizedName: "reserve" },
  { name: "Shoreline", normalizedName: "shoreline" },
  { name: "Lighthouse", normalizedName: "lighthouse" },
  { name: "Streets of Tarkov", normalizedName: "streets-of-tarkov" },
  { name: "Ground Zero", normalizedName: "ground-zero" },
  { name: "Factory", normalizedName: "factory" },
];

const GRAPHQL_QUERY = `
  query OverlayCatalog {
    maps {
      name
      normalizedName
    }
    tasks {
      id
      name
      trader {
        name
      }
      map {
        name
        normalizedName
      }
      objectives {
        id
        description
        type
        maps {
          name
          normalizedName
        }
      }
    }
  }
`;

function normalizeMap(raw: unknown): MapInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) return null;

  const normalizedName =
    typeof obj.normalizedName === "string" && obj.normalizedName.trim()
      ? obj.normalizedName.trim()
      : name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");

  return { name, normalizedName };
}

function normalizeCoord(raw: unknown): TaskObjectiveCoord | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.x !== "number" || typeof obj.z !== "number") return null;
  return {
    x: obj.x,
    y: typeof obj.y === "number" ? obj.y : undefined,
    z: obj.z,
  };
}

function computeOutlineCentroid(outline: unknown): TaskObjectiveCoord | null {
  if (!Array.isArray(outline) || outline.length === 0) return null;
  const coords = outline
    .map(normalizeCoord)
    .filter((c): c is TaskObjectiveCoord => c !== null);
  if (coords.length === 0) return null;

  const sum = coords.reduce(
    (acc, c) => ({ x: acc.x + c.x, z: acc.z + c.z }),
    { x: 0, z: 0 }
  );
  return {
    x: sum.x / coords.length,
    z: sum.z / coords.length,
  };
}

function normalizeObjectives(raw: unknown): TaskObjective[] {
  if (!Array.isArray(raw)) return [];

  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === "object")
    )
    .map((obj) => {
      const maps = Array.isArray(obj.maps)
        ? obj.maps.map(normalizeMap).filter((m): m is MapInfo => m !== null)
        : undefined;

      const zones = Array.isArray(obj.zones)
        ? obj.zones
            .filter((z): z is Record<string, unknown> =>
              Boolean(z && typeof z === "object")
            )
            .map((z) => ({
              map: normalizeMap(z.map) ?? undefined,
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
        ? obj.possibleLocations
            .filter((l): l is Record<string, unknown> =>
              Boolean(l && typeof l === "object")
            )
            .map((l) => ({
              map: normalizeMap(l.map) ?? undefined,
              positions: Array.isArray(l.positions)
                ? l.positions
                    .map(normalizeCoord)
                    .filter((c): c is TaskObjectiveCoord => c !== null)
                : undefined,
            }))
        : undefined;

      return {
        id: typeof obj.id === "string" ? obj.id : undefined,
        description:
          typeof obj.description === "string" ? obj.description : undefined,
        type: typeof obj.type === "string" ? obj.type : undefined,
        maps,
        zones,
        possibleLocations,
      };
    });
}

function normalizeTasks(raw: unknown): TaskInfo[] {
  const list = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === "object" &&
        Array.isArray((raw as { data?: unknown }).data)
      ? (raw as { data: unknown[] }).data
      : [];

  return list
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === "object")
    )
    .map((task) => {
      const traderObj =
        task.trader && typeof task.trader === "object"
          ? (task.trader as Record<string, unknown>)
          : null;

      return {
        id: typeof task.id === "string" ? task.id : undefined,
        name: typeof task.name === "string" ? task.name : "Missão sem nome",
        trader:
          traderObj && typeof traderObj.name === "string"
            ? { name: traderObj.name }
            : undefined,
        map: normalizeMap(task.map),
        objectives: normalizeObjectives(task.objectives),
      };
    });
}

function parsePayload(raw: unknown): TarkovDataPayload {
  const root =
    raw && typeof raw === "object" && "data" in raw
      ? (raw as { data?: Record<string, unknown> }).data
      : (raw as Record<string, unknown> | null);

  const rawMaps = Array.isArray(root?.maps) ? root.maps : [];
  const maps = rawMaps
    .map(normalizeMap)
    .filter((m): m is MapInfo => m !== null);
  const tasks = normalizeTasks(root?.tasks);

  return {
    maps: maps.length > 0 ? maps : FALLBACK_MAPS,
    tasks,
  };
}

export async function fetchTarkovData(): Promise<TarkovDataPayload> {
  // 1) Tenta comando nativo no backend Rust (se você adicionar fetch_tarkov_data)
  try {
    const nativeData = await invoke<unknown>("fetch_tarkov_data");
    return parsePayload(nativeData);
  } catch {
    // Segue para fallback HTTP no frontend
  }

  // 2) Fallback via GraphQL oficial da tarkov.dev
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(TARKOV_GRAPHQL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: GRAPHQL_QUERY }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} em ${TARKOV_GRAPHQL_URL}`);
    }

    const json = await res.json();
    return parsePayload(json);
  } catch (err) {
    console.warn("Falha ao consultar API do Tarkov, usando fallback local:", err);
    return { maps: FALLBACK_MAPS, tasks: [] };
  } finally {
    clearTimeout(timer);
  }
}