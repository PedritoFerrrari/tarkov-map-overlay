import type { PointerEvent } from "react";
import type { MapInfo } from "../types";
import { closeWindow, minimizeWindow, startWindowDrag } from "../services/windowControls";
import { formatAge } from "./positionAge";
import { IconChevron, IconClose, IconGrip, IconLayers, IconMinimize, IconQuests, IconSliders } from "./icons";
import { IconButton, StatusDot } from "./ui";

export type PanelId = "quests" | "settings";

interface TopBarProps {
  mapOptions: MapInfo[];
  selectedMap: string;
  onSelectMap: (key: string) => void;
  /** Nome do andar do jogador; null no térreo ou sem posição. */
  levelName: string | null;
  positionAgeSec: number | null;
  activeQuestsHere: number;
  openPanel: PanelId | null;
  onTogglePanel: (panel: PanelId) => void;
}

/** Barra de cima: arrasta a janela (fora dos controles), troca o mapa e abre os painéis. */
export function TopBar({
  mapOptions,
  selectedMap,
  onSelectMap,
  levelName,
  positionAgeSec,
  activeQuestsHere,
  openPanel,
  onTogglePanel,
}: TopBarProps) {
  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, select, input, a")) return;
    startWindowDrag();
  };

  const ageTone =
    positionAgeSec === null ? "off" : positionAgeSec < 60 ? "ok" : "warn";

  return (
    <header className="topbar ui-autohide" onPointerDown={onPointerDown}>
      <span className="topbar-grip" title="Arraste para mover a janela">
        <IconGrip />
      </span>

      <label className="map-picker" title="Mapa">
        <select
          value={selectedMap}
          onChange={(e) => onSelectMap(e.target.value)}
          aria-label="Mapa"
        >
          {mapOptions.map((m) => (
            <option key={m.normalizedName || m.name} value={m.normalizedName || m.name}>
              {m.name}
            </option>
          ))}
        </select>
        <IconChevron className="map-picker-chevron" size={12} />
      </label>

      <div className="topbar-chips">
        {levelName && (
          <span className="chip chip--floor" title="Andar em que você está">
            <IconLayers size={12} />
            {levelName}
          </span>
        )}
        <span
          className="chip"
          title={positionAgeSec === null ? "Tire um print no jogo para ver sua posição" : "Tempo desde o último print"}
        >
          <StatusDot tone={ageTone} />
          {positionAgeSec === null ? "Sem posição" : `há ${formatAge(positionAgeSec)}`}
        </span>
      </div>

      <div className="topbar-spacer" />

      <IconButton
        label="Missões (M)"
        active={openPanel === "quests"}
        onClick={() => onTogglePanel("quests")}
        badge={activeQuestsHere}
      >
        <IconQuests />
      </IconButton>
      <IconButton
        label="Ajustes (H)"
        active={openPanel === "settings"}
        onClick={() => onTogglePanel("settings")}
      >
        <IconSliders />
      </IconButton>
      <span className="topbar-divider" />
      <IconButton label="Minimizar" onClick={minimizeWindow}>
        <IconMinimize />
      </IconButton>
      <IconButton label="Fechar" className="icon-btn--close" onClick={closeWindow}>
        <IconClose />
      </IconButton>
    </header>
  );
}
