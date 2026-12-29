/** A partir desta idade a seta mostra "há X". */
export const AGE_LABEL_AFTER_SEC = 15;

const FADE_START_SEC = 60;
const FADE_END_SEC = 300;
const MIN_OPACITY = 0.45;

/** "12 s", "3 min", "2 h". */
export function formatAge(sec: number): string {
  const s = Math.max(0, sec);
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}

/** Opacidade da seta: 1 até 1 min, depois cai linearmente até 0.45 aos 5 min. */
export function positionOpacity(sec: number | null): number {
  if (sec === null || sec <= FADE_START_SEC) return 1;
  if (sec >= FADE_END_SEC) return MIN_OPACITY;
  const t = (sec - FADE_START_SEC) / (FADE_END_SEC - FADE_START_SEC);
  return 1 - t * (1 - MIN_OPACITY);
}
