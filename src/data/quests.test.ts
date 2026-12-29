import { describe, expect, it } from "vitest";
import type { TaskInfo } from "../types";
import { getMapLevels } from "./mapLevels";
import {
  isQuestOverrides,
  listQuests,
  questMarkers,
  questStates,
  taskMapKeys,
} from "./quests";

const customs = { name: "Customs", normalizedName: "customs" };
const woods = { name: "Woods", normalizedName: "woods" };

const AQUARIUS: TaskInfo = {
  id: "aquarius",
  name: "Operation Aquarius",
  trader: { name: "Therapist" },
  map: customs,
  objectives: [
    {
      id: "o1",
      description: "Locate the water stockpile",
      maps: [customs],
      zones: [
        // A API às vezes repete a mesma zona.
        { map: customs, position: { x: 232.24, y: 3.39, z: 138.88 }, outline: [
          { x: 231.26, y: 2.92, z: 139.65 },
          { x: 233.38, y: 2.92, z: 139.38 },
          { x: 233.22, y: 2.92, z: 138.11 },
        ] },
        { map: customs, position: { x: 232.24, y: 3.39, z: 138.88 } },
      ],
    },
    { id: "o2", description: "Hand over water", optional: true },
  ],
};

const DEBUT: TaskInfo = {
  id: "debut",
  name: "Debut",
  trader: { name: "Prapor" },
  objectives: [{ id: "d1", description: "Eliminate Scavs", maps: [woods, customs] }],
};

const SHOOTOUT: TaskInfo = {
  id: "shootout",
  name: "Shootout Picnic",
  trader: { name: "Prapor" },
  map: woods,
  objectives: [
    {
      id: "s1",
      description: "Find the stash",
      possibleLocations: [
        { map: woods, positions: [{ x: 1, y: 0, z: 2 }, { x: 3, y: 0, z: 4 }] },
        { map: customs, positions: [{ x: 9, y: 0, z: 9 }] },
      ],
    },
  ],
};

describe("questStates", () => {
  const events = [
    { questId: "aquarius", status: "started" as const, time: 100 },
    { questId: "aquarius", status: "finished" as const, time: 300 },
    { questId: "debut", status: "started" as const, time: 200 },
    { questId: "shootout", status: "failed" as const, time: 250 },
  ];

  it("usa o último evento do log", () => {
    const states = questStates(events, {});
    expect(states.get("aquarius")).toEqual({ state: "finished", source: "log" });
    expect(states.get("debut")).toEqual({ state: "active", source: "log" });
    expect(states.get("shootout")?.state).toBe("failed");
    expect(states.get("nada")).toBeUndefined();
  });

  it("a marcação manual vale até o log ter algo mais novo", () => {
    const states = questStates(events, {
      debut: { active: false, at: 500 }, // desmarcada depois do evento
      aquarius: { active: true, at: 150 }, // marcada, mas o log concluiu depois
      fresh: { active: true, at: 10 }, // sem nada no log
    });
    expect(states.get("debut")).toEqual({ state: "none", source: "manual" });
    expect(states.get("aquarius")).toEqual({ state: "finished", source: "log" });
    expect(states.get("fresh")).toEqual({ state: "active", source: "manual" });
  });

  it("valida o que vem do localStorage", () => {
    expect(isQuestOverrides({ a: { active: true, at: 1 } })).toBe(true);
    expect(isQuestOverrides({ a: { active: "sim", at: 1 } })).toBe(false);
    expect(isQuestOverrides([])).toBe(false);
  });
});

describe("mapas e pontos", () => {
  it("junta os mapas da missão e dos objetivos", () => {
    expect([...taskMapKeys(DEBUT)].sort()).toEqual(["customs", "woods"]);
    expect([...taskMapKeys(SHOOTOUT)].sort()).toEqual(["customs", "woods"]);
  });

  it("gera um ponto por posição, sem repetir, com contorno e andar", () => {
    const markers = questMarkers(AQUARIUS, "aquarius", "customs", getMapLevels("customs"));
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      taskName: "Operation Aquarius",
      label: "Locate the water stockpile",
      x: 232.24,
      z: 138.88,
      level: "2º andar", // dorms, y = 3.4
    });
    expect(markers[0].outline).toHaveLength(3);
  });

  it("só traz os pontos do mapa pedido", () => {
    expect(questMarkers(SHOOTOUT, "s", "woods", null).map((m) => [m.x, m.z])).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(questMarkers(SHOOTOUT, "s", "customs", null)).toHaveLength(1);
    expect(questMarkers(AQUARIUS, "a", "woods", null)).toEqual([]);
  });
});

describe("listQuests", () => {
  const tasks = [SHOOTOUT, DEBUT, AQUARIUS];
  const states = questStates(
    [
      { questId: "debut", status: "started", time: 1 },
      { questId: "shootout", status: "started", time: 1 },
    ],
    {}
  );

  it("ativas: deste mapa primeiro", () => {
    const items = listQuests(tasks, { filter: "active", mapKey: "customs", states, query: "" });
    expect(items.map((i) => [i.task.name, i.onMap])).toEqual([
      ["Debut", true],
      ["Shootout Picnic", true],
    ]);
  });

  it("este mapa e busca por trader", () => {
    expect(
      listQuests(tasks, { filter: "map", mapKey: "woods", states, query: "" }).map((i) => i.key)
    ).toEqual(["debut", "shootout"]);
    expect(
      listQuests(tasks, { filter: "all", mapKey: "woods", states, query: "therap" }).map(
        (i) => i.key
      )
    ).toEqual(["aquarius"]);
  });
});
