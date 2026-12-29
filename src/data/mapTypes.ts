/** Ponto do jogo no plano horizontal: [x, z]. */
export type WorldCorner = [number, number];

export interface LevelExtent {
  /** Faixa de altura [mín, máx) em metros (y do jogo). */
  height: [number, number];
  /** Se existir, a faixa só vale dentro de um destes retângulos [x, z] (um prédio, um bunker...). */
  bounds?: Array<[WorldCorner, WorldCorner]>;
}

export interface MapLevel {
  name: string;
  /** id do grupo do SVG; ausente quando o andar só existe como imagem no tarkov.dev. */
  svgLayer?: string;
  extents: LevelExtent[];
}

/** Um mapa como sai de scripts/update-map-data.mjs (ver mapData.generated.ts). */
export interface GeneratedMap {
  /** Nome do arquivo em public/maps. */
  svg: string;
  /** Largura e altura do viewBox do SVG. */
  viewBox: [number, number];
  /** (x, z) do jogo de dois cantos opostos da área onde o SVG é encaixado (`svgBounds` do tarkov.dev, ou `bounds`). */
  bounds: [WorldCorner, WorldCorner];
  /** `coordinateRotation` do tarkov.dev, em graus (múltiplo de 90). */
  rotation: number;
  /** Grupo do SVG do térreo (os grupos com data-keep-with-group igual a ele vão junto). */
  baseLayer: string;
  /** Faixa de altura do térreo; sem ela o térreo vale para qualquer altura. */
  heightRange?: [number, number];
  /** Na ordem do tarkov.dev: o primeiro andar que contém o jogador ganha. */
  levels: MapLevel[];
}
