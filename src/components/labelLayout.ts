export interface LabelPoint {
  /** Ponto do marcador no ecrã; o texto começa em x + offsetX, com a base em y + 4. */
  x: number;
  y: number;
  text: string;
}

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Largura média de um caractere em negrito, em frações do tamanho da fonte. */
const CHAR_WIDTH = 0.6;

/**
 * Decide que rótulos desenhar: na ordem dada, um rótulo que encostaria num já aceite fica de
 * fora (o marcador continua; o nome volta quando se aproxima o zoom).
 */
export function visibleLabels(
  points: LabelPoint[],
  fontSize = 10,
  offsetX = 9
): boolean[] {
  const placed: Box[] = [];
  return points.map((p) => {
    const box: Box = {
      x1: p.x + offsetX,
      y1: p.y + 4 - fontSize,
      x2: p.x + offsetX + p.text.length * fontSize * CHAR_WIDTH,
      y2: p.y + 4 + fontSize * 0.3,
    };
    const collides = placed.some(
      (b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1
    );
    if (collides) return false;
    placed.push(box);
    return true;
  });
}
