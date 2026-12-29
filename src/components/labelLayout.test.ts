import { describe, expect, it } from "vitest";
import { visibleLabels } from "./labelLayout";

describe("visibleLabels", () => {
  it("mantém rótulos que não se tocam", () => {
    expect(
      visibleLabels([
        { x: 0, y: 0, text: "Gate 3" },
        { x: 0, y: 40, text: "Cellars" },
        { x: 200, y: 0, text: "Med Tent Gate" },
      ])
    ).toEqual([true, true, true]);
  });

  it("esconde o que encostaria num rótulo anterior", () => {
    expect(
      visibleLabels([
        { x: 0, y: 0, text: "Railroad to Reserve" },
        { x: 30, y: 5, text: "Passage Between Rocks" },
        { x: 0, y: 30, text: "Old Gas Station" },
      ])
    ).toEqual([true, false, true]);
  });
});
