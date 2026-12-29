import { describe, expect, it } from "vitest";
import { getMapLevels, pickLevel } from "./mapLevels";

function levelAt(map: string, x: number, y: number, z: number) {
  const levels = getMapLevels(map);
  if (!levels) throw new Error(`sem andares para ${map}`);
  return pickLevel(levels, x, y, z)?.name ?? null;
}

describe("pickLevel", () => {
  it("Customs: 2º andar dos dorms só dentro do prédio", () => {
    expect(levelAt("customs", 200, 4, 150)).toBe("2º andar");
    expect(levelAt("customs", 200, 1, 150)).toBeNull();
    expect(levelAt("customs", -300, 4, 200)).toBeNull();
  });

  it("Factory: andares só pela altura", () => {
    expect(levelAt("factory", 0, 1, 0)).toBeNull();
    expect(levelAt("factory", 0, 4, 0)).toBe("2º andar");
    expect(levelAt("factory", 0, 7, 0)).toBe("3º andar");
    expect(levelAt("factory", 0, -3, 0)).toBe("Túneis");
  });

  it("Labs: 2º nível dentro da área, nível técnico por baixo", () => {
    expect(levelAt("labs", -200, 1, -350)).toBeNull();
    expect(levelAt("labs", -200, 4, -350)).toBe("2º nível");
    expect(levelAt("labs", -200, -2, -350)).toBe("Nível técnico");
  });

  it("o limite de altura de cima não pertence ao andar", () => {
    // Factory: térreo é [-1, 3), 2º andar [3, 6).
    expect(levelAt("factory", 0, 2.999, 0)).toBeNull();
    expect(levelAt("factory", 0, 3, 0)).toBe("2º andar");
  });

  it("mapas sem andares ficam sempre no térreo", () => {
    expect(levelAt("lighthouse", 0, 50, 0)).toBeNull();
  });

  it("variantes usam os andares do mapa principal", () => {
    expect(getMapLevels("the-lab")).toBe(getMapLevels("labs"));
    expect(getMapLevels("nao-existe")).toBeNull();
  });
});
