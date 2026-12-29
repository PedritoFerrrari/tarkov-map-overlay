export interface LabelPoint {
  /** Ponto do marcador no ecrã; o texto começa em x + offsetX, com a base em y + 4. */
  x: number;
  y: number;
  text: string;
  /** Tamanho da fonte e deslocamento do texto, quando diferentes do padrão da chamada. */
  size?: number;
  dx?: number;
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
    const size = p.size ?? fontSize;
    const dx = p.dx ?? offsetX;
    const box: Box = {
      x1: p.x + dx,
      y1: p.y + 4 - size,
      x2: p.x + dx + p.text.length * size * CHAR_WIDTH,
      y2: p.y + 4 + size * 0.3,
    };
    const collides = placed.some(
      (b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1
    );
    if (collides) return false;
    placed.push(box);
    return true;
  });
}
