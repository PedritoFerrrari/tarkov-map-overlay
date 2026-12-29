/**
 * Andares de cada mapa: em que altura (y do jogo) e em que área cada andar vale, e qual grupo
 * (<g id="...">) do SVG o desenha. Os dados vêm do tarkov.dev via mapData.generated.ts.
 */
import { resolveMapKey } from "./mapCalibrations";
import { GENERATED_MAPS } from "./mapData.generated";
import type { LevelExtent, MapLevel, WorldCorner } from "./mapTypes";

export type { LevelExtent, MapLevel } from "./mapTypes";

export interface MapLevels {
  /** Grupo do SVG do térreo (os grupos com data-keep-with-group igual a ele vão junto). */
  baseLayer: string;
  /** Faixa de altura do térreo; sem ela o térreo vale para qualquer altura. */
  heightRange?: [number, number];
  /** Na ordem do tarkov.dev: o primeiro andar que contém o jogador ganha. */
  levels: MapLevel[];
}

export const MAP_LEVELS: Record<string, MapLevels> = Object.fromEntries(
  Object.entries(GENERATED_MAPS).map(([key, m]) => [
    key,
    { baseLayer: m.baseLayer, heightRange: m.heightRange, levels: m.levels },
  ])
);

export function getMapLevels(mapKey: string): MapLevels | null {
  return MAP_LEVELS[resolveMapKey(mapKey)] ?? null;
}

function inRect([a, b]: [WorldCorner, WorldCorner], x: number, z: number) {
  return (
    x >= Math.min(a[0], b[0]) &&
    x <= Math.max(a[0], b[0]) &&
    z >= Math.min(a[1], b[1]) &&
    z <= Math.max(a[1], b[1])
  );
}

function inExtent(e: LevelExtent, x: number, y: number, z: number) {
  if (y < e.height[0] || y >= e.height[1]) return false;
  return !e.bounds || e.bounds.some((rect) => inRect(rect, x, z));
}

function levelContains(level: MapLevel, x: number, y: number, z: number) {
  return level.extents.some((e) => inExtent(e, x, y, z));
}

/**
 * Andar em que o jogador está, ou null para o térreo. Segue a regra do tarkov.dev:
 *   1. um andar limitado a áreas (bounds) que contém o jogador tem prioridade sobre o térreo;
 *   2. senão, se a altura está na faixa do térreo, fica o térreo;
 *   3. senão, o primeiro andar (na ordem da lista) que contém o jogador.
 */
export function pickLevel(
  levels: MapLevels,
  x: number,
  y: number,
  z: number
): MapLevel | null {
  const inBoundedLevel = levels.levels.some(
    (l) => l.extents.some((e) => e.bounds) && levelContains(l, x, y, z)
  );
  const [low, high] = levels.heightRange ?? [-Infinity, Infinity];
  if (!inBoundedLevel && y >= low && y < high) return null;
  return levels.levels.find((l) => levelContains(l, x, y, z)) ?? null;
}
