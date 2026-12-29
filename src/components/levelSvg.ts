import { useEffect, useState } from "react";

/** Opacidade do térreo quando o jogador está noutro andar (o tarkov.dev usa o mesmo valor). */
export const DIMMED_GROUND_OPACITY = 0.2;

function appendStyle(el: Element, declaration: string) {
  const current = el.getAttribute("style");
  el.setAttribute("style", current ? `${current};${declaration}` : declaration);
}

/**
 * Reescreve o SVG do mapa para mostrar só um andar. Os grupos de topo com id são os andares:
 *   - sem andar ativo: só o térreo (e os grupos com data-keep-with-group igual a ele);
 *   - com andar ativo: esse andar por cima do térreo esbatido; os outros ficam escondidos.
 */
export function buildLevelSvg(
  svgText: string,
  baseLayer: string,
  activeLayer: string | null
): string {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const root = doc.documentElement;
  if (root.nodeName !== "svg") return svgText; // erro de parse: mostra o SVG original

  for (const child of Array.from(root.children)) {
    if (child.nodeName !== "g" || !child.id) continue;
    const keepWith = child.getAttribute("data-keep-with-group");
    const isActive =
      activeLayer !== null &&
      (child.id === activeLayer || keepWith === activeLayer);
    const isBase = child.id === baseLayer || keepWith === baseLayer;

    if (isActive) continue;
    if (isBase) {
      if (activeLayer) appendStyle(child, `opacity:${DIMMED_GROUND_OPACITY}`);
      continue;
    }
    appendStyle(child, "display:none");
  }

  return new XMLSerializer().serializeToString(doc);
}

const svgTextCache = new Map<string, Promise<string>>();

function loadSvgText(src: string): Promise<string> {
  let pending = svgTextCache.get(src);
  if (!pending) {
    pending = fetch(src).then((res) => {
      if (!res.ok) throw new Error(`${res.status} ${src}`);
      return res.text();
    });
    pending.catch(() => svgTextCache.delete(src));
    svgTextCache.set(src, pending);
  }
  return pending;
}

interface LevelSvgState {
  src: string | null;
  url: string | null;
  failed: boolean;
}

/**
 * URL (blob:) do SVG do mapa já com só o andar certo visível. Enquanto carrega devolve
 * url null; `failed` indica que o arquivo não pôde ser lido.
 */
export function useLevelSvgUrl(
  src: string | null,
  baseLayer: string | null,
  activeLayer: string | null
): { url: string | null; failed: boolean } {
  const [state, setState] = useState<LevelSvgState>({
    src: null,
    url: null,
    failed: false,
  });

  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    loadSvgText(src)
      .then((text) => {
        if (cancelled) return;
        const svg = baseLayer ? buildLevelSvg(text, baseLayer, activeLayer) : text;
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        setState({ src, url, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ src, url: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [src, baseLayer, activeLayer]);

  // Liberta o blob anterior só depois de o novo estar em uso (e ao desmontar).
  useEffect(() => {
    const { url } = state;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [state]);

  // Ignora o resultado de outro mapa enquanto o novo ainda carrega.
  if (!src || state.src !== src) return { url: null, failed: false };
  return { url: state.url, failed: state.failed };
}
