import { describe, expect, it } from "vitest";
import type { MapExtract } from "../types";
import { filterExtracts } from "./extracts";

const at = { x: 0, y: 0, z: 0 };
const LIST: MapExtract[] = [
  { id: "a", name: "PMC", faction: "pmc", ...at },
  { id: "b", name: "Scav", faction: "scav", ...at },
  { id: "c", name: "Ambos", faction: "shared", ...at },
  { id: "d", name: "Transit", faction: "transit", ...at },
];

const ids = (list: MapExtract[]) => list.map((e) => e.id);

describe("filterExtracts", () => {
  it("filtra por facção mantendo compartilhadas e transits", () => {
    expect(ids(filterExtracts(LIST, "all"))).toEqual(["a", "b", "c", "d"]);
    expect(ids(filterExtracts(LIST, "pmc"))).toEqual(["a", "c", "d"]);
    expect(ids(filterExtracts(LIST, "scav"))).toEqual(["b", "c", "d"]);
    expect(filterExtracts(LIST, "off")).toEqual([]);
  });

  it("mapa sem dados dá lista vazia", () => {
    expect(filterExtracts(undefined, "all")).toEqual([]);
  });
});
