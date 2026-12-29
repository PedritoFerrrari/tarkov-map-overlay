/**
 * Calibração mundo do jogo ↔ imagem do mapa para os SVGs em public/maps.
 *
 * Os SVGs são os mapas do tarkov.dev (github.com/the-hideout/tarkov-dev-svg-maps) e os bounds,
 * rotações e andares vêm do src/data/maps.json do tarkov.dev, via mapData.generated.ts
 * (`npm run update-maps`). Assim a posição de um screenshot cai onde o tarkov.dev desenharia.
 *
 * Como funciona (igual ao CRS do Leaflet usado no tarkov.dev):
 *   1. (x, z) do jogo é rotacionado por `rotation` → eixos do mapa, em metros.
 *   2. O eixo vertical é invertido (no ecrã o y cresce para baixo).
 *   3. O SVG é encaixado (preserveAspectRatio "meet") no retângulo formado pelos `bounds`.
 */

import { GENERATED_MAPS } from "./mapData.generated";
import type { GeneratedMap, WorldCorner } from "./mapTypes";

export type { WorldCorner } from "./mapTypes";

export interface MapCalibration {
  /** Nome do arquivo em public/maps. */
  svg: string;
  /** Largura e altura do viewBox do SVG. */
  viewBox: [number, number];
  /** (x, z) do jogo de dois cantos opostos da área onde o SVG é encaixado. */
  bounds: [WorldCorner, WorldCorner];
  /** Rotação dos eixos do jogo em relação à imagem, em graus (múltiplo de 90). */
  rotation: number;
  /** Pixels no ecrã por metro com zoom 1. */
  pxPerMeter: number;
}

/** Ponto no plano do mapa, em metros: x para a direita, y para baixo. */
export interface MapPoint {
  x: number;
  y: number;
}

export interface MapRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Escala inicial de cada mapa (ajuste de gosto, não vem do tarkov.dev). */
const PX_PER_METER: Record<string, number> = {
  customs: 0.35,
  factory: 0.65,
  "ground-zero": 0.36,
  interchange: 0.28,
  labs: 0.55,
  lighthouse: 0.22,
  reserve: 0.34,
  shoreline: 0.2,
  "streets-of-tarkov": 0.3,
  terminal: 0.26,
  woods: 0.24,
};

function toCalibration(key: string, m: GeneratedMap): MapCalibration {
  return {
    svg: m.svg,
    viewBox: m.viewBox,
    bounds: m.bounds,
    rotation: m.rotation,
    pxPerMeter: PX_PER_METER[key] ?? 0.3,
  };
}

export const MAP_CALIBRATIONS: Record<string, MapCalibration> = Object.fromEntries(
  Object.entries(GENERATED_MAPS).map(([key, m]) => [key, toCalibration(key, m)])
);

/** Variantes que usam as mesmas coordenadas (altMaps do tarkov.dev) e nomes alternativos. */
const MAP_ALIASES: Record<string, string> = {
  "the-lab": "labs",
  "the-lab-dark": "labs",
  "infected-lab": "labs",
  lab: "labs",
  "night-factory": "factory",
  "infected-factory": "factory",
  "ground-zero-21": "ground-zero",
  "ground-zero-tutorial": "ground-zero",
  streets: "streets-of-tarkov",
  streetsoftarkov: "streets-of-tarkov",
  groundzero: "ground-zero",
};

/** Usada quando o mapa não tem calibração: sem imagem, mas os pontos continuam a aparecer. */
const FALLBACK_CALIBRATION: MapCalibration = {
  svg: "",
  viewBox: [1, 1],
  bounds: [[0, 0], [0, 0]],
  rotation: 180,
  pxPerMeter: 0.3,
};

/**
 * Identificadores que o jogo escreve no log ao carregar um raid (`Location: <nameId>` e
 * `scene preset path:<scenePath>`), em minúsculas, para a nossa chave de mapa. Conferidos com
 * json.tarkov.dev/regular/maps. Mapas sem SVG aqui (Icebreaker, Labyrinth...) não entram.
 */
const GAME_MAP_IDS: Record<string, string> = {
  bigmap: "customs",
  "maps/customs_preset.bundle": "customs",
  factory4_day: "factory",
  factory4_night: "factory",
  "maps/factory_day_preset.bundle": "factory",
  "maps/factory_night_preset.bundle": "factory",
  woods: "woods",
  "maps/woods_preset.bundle": "woods",
  lighthouse: "lighthouse",
  "maps/lighthouse_preset.bundle": "lighthouse",
  shoreline: "shoreline",
  "maps/shoreline_preset.bundle": "shoreline",
  rezervbase: "reserve",
  "maps/rezerv_base_preset.bundle": "reserve",
  interchange: "interchange",
  "maps/shopping_mall.bundle": "interchange",
  tarkovstreets: "streets-of-tarkov",
  "maps/city_preset.bundle": "streets-of-tarkov",
  laboratory: "labs",
  laboratory_dark: "labs",
  "maps/laboratory_preset.bundle": "labs",
  "maps/laboratory_dark_preset.bundle": "labs",
  sandbox: "ground-zero",
  sandbox_high: "ground-zero",
  sandbox_start: "ground-zero",
  "maps/sandbox_preset.bundle": "ground-zero",
  "maps/sandbox_high_preset.bundle": "ground-zero",
  "maps/sandbox_start_preset.bundle": "ground-zero",
  terminal: "terminal",
  "maps/terminal_preset.bundle": "terminal",
};

export function resolveMapKey(mapKey: string): string {
  const key = (mapKey || "").trim().toLowerCase();
  return MAP_ALIASES[key] ?? key;
}

/** Chave do mapa para um id lido do log do jogo, ou null se não temos esse mapa. */
export function mapKeyFromGameId(gameId: string): string | null {
  return GAME_MAP_IDS[(gameId || "").trim().toLowerCase()] ?? null;
}

export function getMapCalibration(mapKey: string): MapCalibration {
  return MAP_CALIBRATIONS[resolveMapKey(mapKey)] ?? FALLBACK_CALIBRATION;
}

function rotationTerms(deg: number) {
  const rad = (deg * Math.PI) / 180;
  // Arredonda para que 90/180/270 não deixem resíduos de 1e-16.
  return {
    cos: Math.round(Math.cos(rad) * 1e9) / 1e9,
    sin: Math.round(Math.sin(rad) * 1e9) / 1e9,
  };
}

/** Converte (x, z) do jogo para o plano do mapa (metros, y para baixo). */
export function worldToMap(cal: MapCalibration, x: number, z: number): MapPoint {
  const { cos, sin } = rotationTerms(cal.rotation);
  const rotatedX = x * cos - z * sin;
  const rotatedY = x * sin + z * cos;
  return { x: rotatedX, y: -rotatedY };
}

/** Inverso de worldToMap: ponto do plano do mapa → (x, z) do jogo. */
export function mapToWorld(cal: MapCalibration, p: MapPoint): { x: number; z: number } {
  const { cos, sin } = rotationTerms(cal.rotation);
  const rotatedX = p.x;
  const rotatedY = -p.y;
  return {
    x: rotatedX * cos + rotatedY * sin,
    z: -rotatedX * sin + rotatedY * cos,
  };
}

/** Retângulo, no plano do mapa, ocupado pelo desenho do SVG (já com o encaixe "meet"). */
export function getImageRect(cal: MapCalibration): MapRect {
  const a = worldToMap(cal, cal.bounds[0][0], cal.bounds[0][1]);
  const b = worldToMap(cal, cal.bounds[1][0], cal.bounds[1][1]);
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const boxW = Math.abs(a.x - b.x);
  const boxH = Math.abs(a.y - b.y);

  const [vbW, vbH] = cal.viewBox;
  // Igual ao preserveAspectRatio "meet" do navegador: o SVG fica centrado, sem distorcer.
  const k = Math.min(boxW / vbW, boxH / vbH);
  const width = vbW * k;
  const height = vbH * k;

  return {
    x: left + (boxW - width) / 2,
    y: top + (boxH - height) / 2,
    width,
    height,
  };
}

export function getMapCenter(cal: MapCalibration): MapPoint {
  const r = getImageRect(cal);
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

/**
 * Converte o yaw do screenshot (0° = olhando para +z, 90° = para +x) para o ângulo do
 * `rotate()` do SVG no ecrã (0° = seta para cima, sentido horário).
 */
export function headingToScreenDeg(cal: MapCalibration, yawDeg: number): number {
  const rad = (yawDeg * Math.PI) / 180;
  const dir = worldToMap(cal, Math.sin(rad), Math.cos(rad));
  return (Math.atan2(dir.x, -dir.y) * 180) / Math.PI;
}
