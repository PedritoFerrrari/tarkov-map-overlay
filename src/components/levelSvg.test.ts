// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { buildLevelSvg, DIMMED_GROUND_OPACITY } from "./levelSvg";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
  <g id="Ground_Level"><rect width="1" height="1"/></g>
  <g id="Ground_Labels" data-keep-with-group="Ground_Level"/>
  <g id="Second_Floor" style="fill:red"/>
  <g id="Second_Labels" data-keep-with-group="Second_Floor"/>
  <g id="Third_Floor"/>
  <g><rect width="2" height="2"/></g>
</svg>`;

function styles(svgText: string) {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const out: Record<string, string | null> = {};
  for (const g of Array.from(doc.documentElement.children)) {
    if (g.id) out[g.id] = g.getAttribute("style");
  }
  return out;
}

describe("buildLevelSvg", () => {
  it("no térreo esconde os outros andares", () => {
    expect(styles(buildLevelSvg(SVG, "Ground_Level", null))).toEqual({
      Ground_Level: null,
      Ground_Labels: null,
      Second_Floor: "fill:red;display:none",
      Second_Labels: "display:none",
      Third_Floor: "display:none",
    });
  });

  it("noutro andar mostra esse andar sobre o térreo esbatido", () => {
    const dim = `opacity:${DIMMED_GROUND_OPACITY}`;
    expect(styles(buildLevelSvg(SVG, "Ground_Level", "Second_Floor"))).toEqual({
      Ground_Level: dim,
      Ground_Labels: dim,
      Second_Floor: "fill:red",
      Second_Labels: null,
      Third_Floor: "display:none",
    });
  });

  it("grupos sem id ficam como estão", () => {
    const out = buildLevelSvg(SVG, "Ground_Level", "Third_Floor");
    const doc = new DOMParser().parseFromString(out, "image/svg+xml");
    const anonymous = Array.from(doc.documentElement.children).find(
      (g) => g.nodeName === "g" && !g.id
    );
    expect(anonymous?.getAttribute("style")).toBeNull();
  });
});
