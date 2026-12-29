#!/usr/bin/env node
/**
 * Regenera src/data/mapData.generated.ts a partir dos dados do tarkov.dev
 * (github.com/the-hideout/tarkov-dev, src/data/maps.json).
 *
 *   npm run update-maps                        baixa o maps.json e regenera o arquivo
 *   npm run update-maps -- --update-svgs       também troca os SVGs de public/maps pelos do tarkov.dev
 *   npm run update-maps -- --from maps.json    usa um maps.json local em vez de baixar
 *
 * O viewBox de cada mapa é lido do SVG local, então o arquivo gerado sempre bate com os SVGs
 * que o app serve. Rode `npm test` depois para conferir.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAPS_JSON_URL =
  "https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json";
const SVG_BASE_URL =
  "https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/main/";
const SVG_DIR = path.join(ROOT, "public", "maps");
const OUT_FILE = path.join(ROOT, "src", "data", "mapData.generated.ts");

/** Nossa chave → chave do mapa no tarkov.dev. */
const MAPS = [
  ["customs", "customs"],
  ["factory", "factory"],
  ["ground-zero", "ground-zero"],
  ["interchange", "interchange"],
  ["labs", "the-lab"],
  ["lighthouse", "lighthouse"],
  ["reserve", "reserve"],
  ["shoreline", "shoreline"],
  ["streets-of-tarkov", "streets-of-tarkov"],
  ["terminal", "terminal"],
  ["woods", "woods"],
];

/**
 * O tarkov.dev hoje desenha o Labs com tiles, sem SVG. Os bounds abaixo são os que ele usava com
 * o SVG (maps.json no commit 3785ea3, arquivo Labs-First_Level.svg, cuja geometria é idêntica à
 * do Labs.svg) e os grupos são os do próprio Labs.svg. As faixas de altura continuam vindo do
 * tarkov.dev.
 */
const LABS_OVERRIDE = {
  svg: "Labs.svg",
  bounds: [[-88, -495], [-299, -193]],
  rotation: 270,
  baseLayer: "First_Level",
  levelSvgLayers: { "Second Level": "Second_Level", Technical: "Technical_Level" },
};

const LEVEL_NAMES = {
  "2nd Floor": "2º andar",
  "3rd Floor": "3º andar",
  "4th Floor": "4º andar",
  "5th Floor": "5º andar",
  Underground: "Subsolo",
  Garage: "Garagem",
  Tunnels: "Túneis",
  Bunkers: "Bunkers",
  "Second Level": "2º nível",
  Technical: "Nível técnico",
};

const args = process.argv.slice(2);
const updateSvgs = args.includes("--update-svgs");
const fromIdx = args.indexOf("--from");
const warnings = [];
const warn = (msg) => {
  warnings.push(msg);
  console.warn(`aviso: ${msg}`);
};

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${url}`);
  return res.text();
}

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

function readViewBox(svgText, file) {
  const rootTag = svgText.match(/<svg\b[^>]*>/)?.[0] ?? "";
  const vb = rootTag.match(/viewBox="([^"]+)"/)?.[1];
  if (!vb) throw new Error(`${file}: SVG sem viewBox`);
  const [x, y, w, h] = vb.trim().split(/[\s,]+/).map(Number);
  if (x !== 0 || y !== 0) throw new Error(`${file}: viewBox que não começa em 0 0 não é suportado`);
  return [w, h];
}

const hasGroup = (svgText, id) => new RegExp(`<g\\b[^>]*\\sid="${id}"`).test(svgText);
const num = (v) => JSON.stringify(v);
const corner = (c) => `[${num(c[0])}, ${num(c[1])}]`;

async function main() {
  const mapsJson =
    fromIdx >= 0
      ? fs.readFileSync(path.resolve(args[fromIdx + 1]), "utf8")
      : await fetchText(MAPS_JSON_URL);
  const upstream = JSON.parse(mapsJson);
  const byKey = {};
  for (const group of upstream) {
    for (const m of group.maps) if (m.projection === "interactive") byKey[m.key] = m;
  }

  const out = [];
  for (const [ours, td] of MAPS) {
    const m = byKey[td];
    if (!m) throw new Error(`tarkov.dev não tem mais o mapa "${td}"`);
    const isLabs = ours === "labs";
    const svg = isLabs ? LABS_OVERRIDE.svg : m.svgPath?.split("/").pop();
    if (!svg) throw new Error(`${td}: o tarkov.dev não tem mais SVG para este mapa`);
    const bounds = isLabs ? LABS_OVERRIDE.bounds : (m.svgBounds ?? m.bounds);
    const rotation = isLabs ? LABS_OVERRIDE.rotation : m.coordinateRotation;
    const baseLayer = isLabs ? LABS_OVERRIDE.baseLayer : m.svgLayer;

    const localPath = path.join(SVG_DIR, svg);
    const upstreamSvg = await fetchText(SVG_BASE_URL + svg);
    const localSvg = fs.existsSync(localPath) ? fs.readFileSync(localPath, "utf8") : null;
    if (localSvg === null || sha256(localSvg) !== sha256(upstreamSvg)) {
      if (updateSvgs) {
        fs.writeFileSync(localPath, upstreamSvg);
        console.log(`SVG atualizado: public/maps/${svg}`);
      } else {
        warn(`public/maps/${svg} difere do tarkov.dev (use --update-svgs para baixar)`);
      }
    }
    const svgText = fs.readFileSync(localPath, "utf8");
    const viewBox = readViewBox(svgText, svg);
    if (!hasGroup(svgText, baseLayer)) warn(`${svg}: grupo do térreo "${baseLayer}" não existe`);

    out.push(`  ${ours.includes("-") ? JSON.stringify(ours) : ours}: {`);
    out.push(`    svg: "${svg}",`);
    out.push(`    viewBox: [${num(viewBox[0])}, ${num(viewBox[1])}],`);
    out.push(`    bounds: [${corner(bounds[0])}, ${corner(bounds[1])}],`);
    out.push(`    rotation: ${num(rotation)},`);
    out.push(`    baseLayer: "${baseLayer}",`);
    if (m.heightRange) out.push(`    heightRange: [${num(m.heightRange[0])}, ${num(m.heightRange[1])}],`);

    const layers = m.layers ?? [];
    if (layers.length === 0) {
      out.push("    levels: [],");
    } else {
      out.push("    levels: [");
      for (const layer of layers) {
        const name = LEVEL_NAMES[layer.name] ?? layer.name;
        if (!LEVEL_NAMES[layer.name]) warn(`${td}: andar "${layer.name}" sem tradução`);
        const svgLayer = isLabs ? LABS_OVERRIDE.levelSvgLayers[layer.name] : layer.svgLayer;
        if (svgLayer && !hasGroup(svgText, svgLayer)) warn(`${svg}: grupo "${svgLayer}" não existe`);
        out.push("      {");
        out.push(`        name: ${JSON.stringify(name)},`);
        if (svgLayer) out.push(`        svgLayer: "${svgLayer}",`);
        else out.push("        // Só existe como imagem no tarkov.dev, não há grupo no SVG.");
        out.push("        extents: [");
        for (const e of layer.extents ?? []) {
          const height = `height: [${num(e.height[0])}, ${num(e.height[1])}]`;
          if (!e.bounds) {
            out.push(`          { ${height} },`);
            continue;
          }
          out.push("          {");
          out.push(`            ${height},`);
          out.push("            bounds: [");
          for (const b of e.bounds) {
            const label = b[2] ? ` // ${b[2]}` : "";
            out.push(`              [${corner(b[0])}, ${corner(b[1])}],${label}`);
          }
          out.push("            ],");
          out.push("          },");
        }
        out.push("        ],");
        out.push("      },");
      }
      out.push("    ],");
    }
    out.push("  },");
  }

  const header = `// Gerado por scripts/update-map-data.mjs a partir do tarkov.dev — não edite à mão.
// Para atualizar: npm run update-maps
import type { GeneratedMap } from "./mapTypes";

export const GENERATED_MAPS: Record<string, GeneratedMap> = {
`;
  fs.writeFileSync(OUT_FILE, `${header}${out.join("\n")}\n};\n`);
  console.log(`Escrito ${path.relative(ROOT, OUT_FILE)} (${MAPS.length} mapas).`);
  if (warnings.length) console.log(`${warnings.length} aviso(s) acima.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
