import { beforeEach, describe, expect, it, vi } from "vitest";
import payload from "./__fixtures__/tarkovPayload.json";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { fetchTarkovData, normalizeExtracts } from "./tarkovApi";

describe("fetchTarkovData", () => {
  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue({ ...payload, source: "network" });
  });

  it("chama o comando do Rust", async () => {
    await fetchTarkovData();
    expect(invoke).toHaveBeenCalledWith("fetch_tarkov_data");
  });

  it("traduz missões e traders", async () => {
    const data = await fetchTarkovData();
    expect(data.source).toBe("network");
    expect(data.fetchedAt).toBe(payload.fetchedAt);

    const byName = Object.fromEntries(data.tasks.map((t) => [t.name, t]));
    expect(Object.keys(byName).sort()).toEqual(["Debut", "Operation Aquarius"]);
    expect(byName["Debut"].trader?.name).toBe("Prapor");
    expect(byName["Operation Aquarius"].trader?.name).toBe("Therapist");

    const objective = byName["Operation Aquarius"].objectives?.find((o) =>
      o.description?.includes("water stockpile")
    );
    expect(objective?.zones?.[0]?.map?.normalizedName).toBe("customs");
    expect(objective?.zones?.[0]?.position).toMatchObject({ x: 232.24, z: 138.88 });
  });

  it("lista os mapas com os nossos nomes", async () => {
    const data = await fetchTarkovData();
    const keys = data.maps.map((m) => m.normalizedName);
    expect(keys).toEqual(expect.arrayContaining(["customs", "factory", "labs"]));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("monta as extrações por mapa, com nome traduzido e facção", async () => {
    const { extracts } = await fetchTarkovData();
    expect(Object.keys(extracts).sort()).toEqual(["customs", "factory", "labs"]);

    expect(extracts.customs.map((e) => [e.name, e.faction])).toEqual([
      ["Old Gas Station", "scav"],
      ["Railroad to Reserve", "pmc"],
      ["UN Checkpoint", "pmc"],
      ["Administration Gate", "scav"],
      ["Transit to Reserve", "transit"],
    ]);
    expect(extracts.customs[0]).toMatchObject({ x: 310.71, y: -1.63, z: -174.95 });

    expect(extracts.labs.map((e) => e.faction)).toContain("shared");
  });

  it("usa o Factory de dia, não o noturno, e não repete ids", async () => {
    const { extracts } = await fetchTarkovData();
    const names = extracts.factory.map((e) => e.name);
    expect(names).toContain("Med Tent Gate");
    expect(names).not.toContain("Camera Bunker Door"); // só existe no noturno
    const ids = extracts.factory.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("repassa o cache quando o download falhou", async () => {
    invoke.mockResolvedValue({ ...payload, source: "cache", error: "sem rede" });
    const data = await fetchTarkovData();
    expect(data.source).toBe("cache");
    expect(data.error).toBe("sem rede");
    expect(data.tasks.length).toBe(2);
  });

  it("sem dados nenhuns cai nos mapas conhecidos", async () => {
    invoke.mockRejectedValue(new Error("sem rede e sem cache"));
    const data = await fetchTarkovData();
    expect(data.source).toBe("fallback");
    expect(data.error).toBe("sem rede e sem cache");
    expect(data.tasks).toEqual([]);
    expect(data.extracts).toEqual({});
    expect(data.maps.some((m) => m.normalizedName === "customs")).toBe(true);
  });
});

describe("normalizeExtracts", () => {
  it("dá nome aos transits que vêm sem tradução", () => {
    const maps = {
      "5704e3c2d2720bac5b8b4567": {
        id: "5704e3c2d2720bac5b8b4567",
        normalizedName: "woods",
        extracts: [],
        transits: [
          { id: "1", description: "tr_woods_eol_01_DESC", map: "6abfb97d7cf98258c40ebf11", position: { x: 1, y: 0, z: 2 } },
          { id: "2", description: "tr_woods_xx_DESC", map: "nao-existe", position: { x: 3, y: 0, z: 4 } },
        ],
      },
    };
    const dict = {
      tr_woods_eol_01_DESC: "tr_woods_eol_01_DESC",
      "6abfb97d7cf98258c40ebf11 Name": "End of the Line",
    };
    expect(normalizeExtracts(maps, dict).woods.map((e) => e.name)).toEqual([
      "Transit to End of the Line",
      "Transit",
    ]);
  });
});
