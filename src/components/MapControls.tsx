import { IconCrosshair, IconMap, IconMinus, IconPlus, IconRadar } from "./icons";
import { IconButton } from "./ui";

interface MapControlsProps {
  radarMode: boolean;
  onToggleRadar: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  followPlayer: boolean;
  onToggleFollow: () => void;
}

export function MapControls(p: MapControlsProps) {
  return (
    <div className="map-controls ui-autohide" role="toolbar" aria-label="Controles do mapa">
      <IconButton
        label={p.radarMode ? "Ver mapa inteiro" : "Ver como radar"}
        onClick={p.onToggleRadar}
      >
        {p.radarMode ? <IconMap /> : <IconRadar />}
      </IconButton>
      <span className="map-controls-sep" />
      <IconButton label="Aproximar" onClick={p.onZoomIn}>
        <IconPlus />
      </IconButton>
      <IconButton label="Afastar" onClick={p.onZoomOut}>
        <IconMinus />
      </IconButton>
      <span className="map-controls-sep" />
      <IconButton
        label={p.followPlayer ? "Parar de seguir" : "Centralizar e seguir o jogador"}
        onClick={p.onToggleFollow}
        active={p.followPlayer}
      >
        <IconCrosshair />
      </IconButton>
    </div>
  );
}
