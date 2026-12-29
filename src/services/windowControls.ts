/**
 * A janela não tem bordas: arrastar, redimensionar, minimizar, fechar e "encostar num canto"
 * são feitos daqui. A posição e o tamanho ficam salvos pelo tauri-plugin-window-state (Rust).
 */
import { currentMonitor, getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";

export type SnapPosition =
  | "top-left"
  | "top"
  | "top-right"
  | "left"
  | "center"
  | "right"
  | "bottom-left"
  | "bottom"
  | "bottom-right";

export const SNAP_GRID: SnapPosition[] = [
  "top-left",
  "top",
  "top-right",
  "left",
  "center",
  "right",
  "bottom-left",
  "bottom",
  "bottom-right",
];

function report(action: string) {
  return (err: unknown) => console.error(`Janela: falha ao ${action}:`, err);
}

export function startWindowDrag() {
  getCurrentWindow().startDragging().catch(report("arrastar"));
}

export function startWindowResize() {
  getCurrentWindow().startResizeDragging("SouthEast").catch(report("redimensionar"));
}

export function minimizeWindow() {
  getCurrentWindow().minimize().catch(report("minimizar"));
}

export function closeWindow() {
  getCurrentWindow().close().catch(report("fechar"));
}

/** Encosta a janela na posição dada da área útil do monitor (sem a barra de tarefas). */
export async function snapWindow(position: SnapPosition, margin = 16): Promise<void> {
  const win = getCurrentWindow();
  const monitor = await currentMonitor();
  if (!monitor) throw new Error("monitor não encontrado");
  const size = await win.outerSize();
  const area = monitor.workArea ?? { position: monitor.position, size: monitor.size };
  const m = Math.round(margin * monitor.scaleFactor);

  const [row, col] = (() => {
    const i = SNAP_GRID.indexOf(position);
    return [Math.floor(i / 3), i % 3];
  })();
  const span = (start: number, total: number, own: number, slot: number) =>
    slot === 0
      ? start + m
      : slot === 1
        ? start + Math.round((total - own) / 2)
        : start + total - own - m;

  await win.setPosition(
    new PhysicalPosition(
      span(area.position.x, area.size.width, size.width, col),
      span(area.position.y, area.size.height, size.height, row)
    )
  );
}
