/**
 * Missões: estado (ativa/concluída) a partir do histórico lido dos logs do jogo + marcações
 * manuais, em que mapas cada uma tem objetivos, e os pontos a desenhar no mapa.
 */
import type { MapInfo, TaskInfo, TaskObjective, TaskObjectiveCoord } from "../types";
import { resolveMapKey } from "./mapCalibrations";
import { MapLevels, pickLevel } from "./mapLevels";

/** Evento `quest-event` / item de `get_quest_history` (quests.rs). */
export interface QuestEvent {
  questId: string;
  status: "started" | "failed" | "finished";
  /** ms desde 1970. */
  time: number;
}

export interface QuestHistory {
  profileId: string | null;
  sessionMode: string | null;
  events: QuestEvent[];
  scannedFolders: number;
  scanning: boolean;
}

/** Marcação feita no overlay. Vale até haver um evento mais novo no log. */
export interface QuestOverride {
  active: boolean;
  /** Date.now() da marcação. */
  at: number;
}

export type QuestState = "active" | "finished" | "failed" | "none";

export interface QuestStateInfo {
  state: QuestState;
  source: "log" | "manual";
}

export type QuestFilter = "active" | "map" | "all";

export function isQuestOverrides(v: unknown): v is Record<string, QuestOverride> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  return Object.values(v).every(
    (o) =>
      typeof o === "object" &&
      o !== null &&
      typeof (o as QuestOverride).active === "boolean" &&
      typeof (o as QuestOverride).at === "number"
  );
}

const FROM_LOG: Record<QuestEvent["status"], QuestState> = {
  started: "active",
  finished: "finished",
  failed: "failed",
};

/** Estado de cada missão: o mais recente entre o último evento do log e a marcação manual. */
export function questStates(
  events: QuestEvent[],
  overrides: Record<string, QuestOverride>
): Map<string, QuestStateInfo> {
  const lastEvent = new Map<string, QuestEvent>();
  for (const e of events) {
    const prev = lastEvent.get(e.questId);
    if (!prev || e.time >= prev.time) lastEvent.set(e.questId, e);
  }

  const states = new Map<string, QuestStateInfo>();
  for (const [id, e] of lastEvent) {
    states.set(id, { state: FROM_LOG[e.status], source: "log" });
  }
  for (const [id, o] of Object.entries(overrides)) {
    const e = lastEvent.get(id);
    if (e && e.time > o.at) continue;
    const fallback = e && e.status !== "started" ? FROM_LOG[e.status] : "none";
    states.set(id, { state: o.active ? "active" : fallback, source: "manual" });
  }
  return states;
}

function mapKeyOf(map: MapInfo | null | undefined): string | null {
  const key = map?.normalizedName ?? map?.name;
  return key ? resolveMapKey(key) : null;
}

/** Mapas (nossas chaves) em que a missão tem algo a fazer. */
export function taskMapKeys(task: TaskInfo): Set<string> {
  const keys = new Set<string>();
  const add = (m: MapInfo | null | undefined) => {
    const k = mapKeyOf(m);
    if (k) keys.add(k);
  };
  add(task.map);
  for (const o of task.objectives ?? []) {
    o.maps?.forEach(add);
    o.zones?.forEach((z) => add(z.map));
    o.possibleLocations?.forEach((l) => add(l.map));
  }
  return keys;
}

export function objectiveMapKeys(o: TaskObjective): Set<string> {
  const keys = new Set<string>();
  for (const m of [
    ...(o.maps ?? []),
    ...(o.zones ?? []).map((z) => z.map),
    ...(o.possibleLocations ?? []).map((l) => l.map),
  ]) {
    const k = mapKeyOf(m);
    if (k) keys.add(k);
  }
  return keys;
}

export interface QuestMarker {
  id: string;
  taskId: string;
  taskName: string;
  objectiveId: string;
  /** Descrição do objetivo. */
  label: string;
  optional: boolean;
  x: number;
  y?: number;
  z: number;
  /** Contorno da zona, quando a API traz um. */
  outline?: { x: number; z: number }[];
  /** Andar do ponto (nome; null = térreo). undefined quando a API não traz a altura. */
  level?: string | null;
}

export function taskKey(task: TaskInfo, index: number): string {
  return task.id ?? `${task.name}-${index}`;
}

/** Pontos de uma missão no mapa dado (zonas e locais possíveis), sem repetir posições. */
export function questMarkers(
  task: TaskInfo,
  taskId: string,
  mapKey: string,
  levels: MapLevels | null
): QuestMarker[] {
  const target = resolveMapKey(mapKey);
  const markers: QuestMarker[] = [];
  const seen = new Set<string>();

  const push = (
    o: TaskObjective,
    oIdx: number,
    p: TaskObjectiveCoord,
    outline?: TaskObjectiveCoord[]
  ) => {
    const key = `${oIdx}:${p.x.toFixed(1)}:${p.z.toFixed(1)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const level =
      p.y === undefined || !levels ? undefined : pickLevel(levels, p.x, p.y, p.z)?.name ?? null;
    markers.push({
      id: `${taskId}:${markers.length}`,
      taskId,
      taskName: task.name,
      objectiveId: o.id ?? String(oIdx),
      label: o.description || `Objetivo ${oIdx + 1}`,
      optional: o.optional === true,
      x: p.x,
      y: p.y,
      z: p.z,
      outline: outline && outline.length >= 3 ? outline.map((c) => ({ x: c.x, z: c.z })) : undefined,
      level,
    });
  };

  (task.objectives ?? []).forEach((o, oIdx) => {
    // Sem mapa no ponto: vale se o objetivo (ou a missão) for deste mapa.
    const objectiveHere =
      objectiveMapKeys(o).has(target) || mapKeyOf(task.map) === target;
    const here = (m: MapInfo | undefined) => {
      const k = mapKeyOf(m);
      return k ? k === target : objectiveHere;
    };
    for (const z of o.zones ?? []) {
      if (z.position && here(z.map)) push(o, oIdx, z.position, z.outline);
    }
    for (const l of o.possibleLocations ?? []) {
      if (!here(l.map)) continue;
      for (const p of l.positions ?? []) push(o, oIdx, p);
    }
  });
  return markers;
}

export interface QuestListOptions {
  filter: QuestFilter;
  mapKey: string;
  states: Map<string, QuestStateInfo>;
  query: string;
}

export interface QuestListItem {
  task: TaskInfo;
  key: string;
  state: QuestState;
  onMap: boolean;
}

/** Lista do painel: filtrada e ordenada (deste mapa e ativas primeiro). */
export function listQuests(tasks: TaskInfo[], opts: QuestListOptions): QuestListItem[] {
  const target = resolveMapKey(opts.mapKey);
  const query = opts.query.trim().toLowerCase();
  const items: QuestListItem[] = [];

  tasks.forEach((task, i) => {
    const key = taskKey(task, i);
    const state = opts.states.get(key)?.state ?? "none";
    const onMap = taskMapKeys(task).has(target);
    if (opts.filter === "active" && state !== "active") return;
    if (opts.filter === "map" && !onMap) return;
    if (query) {
      const trader = task.trader?.name?.toLowerCase() ?? "";
      if (!task.name.toLowerCase().includes(query) && !trader.includes(query)) return;
    }
    items.push({ task, key, state, onMap });
  });

  const rank = (item: QuestListItem) =>
    (item.onMap ? 0 : 2) + (item.state === "active" ? 0 : 1);
  return items.sort(
    (a, b) => rank(a) - rank(b) || a.task.name.localeCompare(b.task.name)
  );
}
