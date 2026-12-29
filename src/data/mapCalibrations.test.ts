import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import extractPositions from "./__fixtures__/extractPositions.json";
import {
  getImageRect,
  getMapCalibration,
  headingToScreenDeg,
  MAP_CALIBRATIONS,
  mapKeyFromGameId,
  mapToWorld,
  resolveMapKey,
  worldToMap,
} from "./mapCalibrations";
import { GENERATED_MAPS } from "./mapData.generated";

const MAPS_DIR = new URL("../../public/maps/", import.meta.url);

/** Diferença entre dois ângulos em graus, em [0, 180]. */
function angleDiff(a: number, b: number) {
  const d = (((a - b) % 360) + 360) % 360;
  return Math.min(d, 360 - d);
}

describe("dados gerados", () => {
  it("cobre os 11 mapas com SVG", () => {
    expect(Object.keys(GENERATED_MAPS).sort()).toEqual([
      "customs",
      "factory",
      "ground-zero",
      "interchange",
      "labs",
      "lighthouse",
      "reserve",
      "shoreline",
      "streets-of-tarkov",
      "terminal",
      "woods",
    ]);
  });

  it.each(Object.entries(GENERATED_MAPS))(
    "%s: o viewBox gerado é o do arquivo SVG",
    (_key, map) => {
      const svg = readFileSync(new URL(map.svg, MAPS_DIR), "utf8");
      const match = /<svg\b[^>]*\sviewBox="([^"]+)"/.exec(svg);
      expect(match, `sem viewBox em ${map.svg}`).not.toBeNull();
      const [, , w, h] = match![1].trim().split(/[\s,]+/).map(Number);
      expect(w).toBeCloseTo(map.viewBox[0], 3);
      expect(h).toBeCloseTo(map.viewBox[1], 3);
    }
  );

  it.each(Object.entries(GENERATED_MAPS))(
    "%s: o SVG tem os grupos do térreo e dos andares",
    (_key, map) => {
      const svg = readFileSync(new URL(map.svg, MAPS_DIR), "utf8");
      const layers = [map.baseLayer, ...map.levels.map((l) => l.svgLayer)];
      for (const layer of layers) {
        if (!layer) continue;
        expect(svg, `grupo ${layer} em ${map.svg}`).toContain(`id="${layer}"`);
      }
    }
  );
});

describe("projeção", () => {
  it.each([0, 90, 180, 270])("mapToWorld desfaz worldToMap (rotação %i)", (rotation) => {
    const cal = { ...getMapCalibration("customs"), rotation };
    for (const [x, z] of [
      [0, 0],
      [123.4, -56.7],
      [-300, 250],
    ]) {
      const back = mapToWorld(cal, worldToMap(cal, x, z));
      expect(back.x).toBeCloseTo(x, 9);
      expect(back.z).toBeCloseTo(z, 9);
    }
  });

  // Marcadores do tarkov.dev: rotate(yaw + coordinateRotation), +180 para mapas a 90/270.
  it.each(Object.keys(MAP_CALIBRATIONS))("%s: a seta aponta como no tarkov.dev", (key) => {
    const cal = getMapCalibration(key);
    const extra = cal.rotation % 180 === 90 ? 180 : 0;
    for (let yaw = 0; yaw < 360; yaw += 15) {
      expect(angleDiff(headingToScreenDeg(cal, yaw), yaw + cal.rotation + extra)).toBeLessThan(
        1e-9
      );
    }
  });

  // Extrações e transits da API caem dentro do desenho do mapa (uma calibração errada as
  // espalharia para fora, como acontecia antes). Exceções conhecidas: saídas na borda, fora do
  // desenho também no tarkov.dev, e duas do Ground Zero a centenas de metros da área do SVG.
  const KNOWN_OUTSIDE: Record<string, string[]> = {
    customs: ["Railroad Passage (Flare)"],
    "ground-zero": ["Pinewood Basement (Co-Op)", "UN Roadblock South", "Scav Bunker"],
  };

  it.each(Object.entries(extractPositions as unknown as Record<string, [number, number, string][]>))(
    "%s: extrações da API ficam dentro da imagem",
    (key, points) => {
      const cal = getMapCalibration(key);
      const rect = getImageRect(cal);
      const marginX = rect.width * 0.02;
      const marginY = rect.height * 0.02;
      const outside = points.filter(([x, z]) => {
        const p = worldToMap(cal, x, z);
        return (
          p.x < rect.x - marginX ||
          p.x > rect.x + rect.width + marginX ||
          p.y < rect.y - marginY ||
          p.y > rect.y + rect.height + marginY
        );
      });
      expect(points.length).toBeGreaterThan(0);
      expect(outside.map(([, , name]) => name)).toEqual(KNOWN_OUTSIDE[key] ?? []);
    }
  );
});

describe("nomes de mapa", () => {
  it.each([
    ["bigmap", "customs"],
    ["BigMap", "customs"],
    ["factory4_day", "factory"],
    ["factory4_night", "factory"],
    ["RezervBase", "reserve"],
    ["TarkovStreets", "streets-of-tarkov"],
    ["laboratory", "labs"],
    ["Sandbox_high", "ground-zero"],
    ["maps/city_preset.bundle", "streets-of-tarkov"],
    ["maps/shopping_mall.bundle", "interchange"],
    ["maps/rezerv_base_preset.bundle", "reserve"],
  ])("id do log %s → %s", (gameId, key) => {
    expect(mapKeyFromGameId(gameId)).toBe(key);
  });

  it("mapas sem planta no log dão null", () => {
    expect(mapKeyFromGameId("Labyrinth")).toBeNull();
    expect(mapKeyFromGameId("")).toBeNull();
  });

  it("todo id do log aponta para um mapa calibrado", () => {
    for (const id of ["bigmap", "woods", "lighthouse", "shoreline", "interchange", "terminal"]) {
      expect(MAP_CALIBRATIONS[mapKeyFromGameId(id)!]).toBeDefined();
    }
  });

  it("variantes usam a calibração do mapa principal", () => {
    expect(resolveMapKey("the-lab")).toBe("labs");
    expect(resolveMapKey("Night-Factory")).toBe("factory");
    expect(getMapCalibration("ground-zero-21")).toBe(getMapCalibration("ground-zero"));
  });

  it("mapa desconhecido usa a calibração vazia", () => {
    expect(getMapCalibration("nao-existe").svg).toBe("");
  });
});
