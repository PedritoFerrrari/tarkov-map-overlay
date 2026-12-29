import { useState } from "react";
import type { ExtractFilter } from "../data/extracts";
import { mapKeyFromGameId } from "../data/mapCalibrations";
import type { QuestHistory } from "../data/quests";
import { SNAP_GRID, SnapPosition } from "../services/windowControls";
import type { ExtractFaction, PlayerPosition, WatchStatus } from "../types";
import { IconCamera, IconClose, IconRefresh } from "./icons";
import { EXTRACT_COLORS, EXTRACT_LABELS, QUEST_COLOR } from "./mapColors";
import { Field, Section, Segmented, StatusDot, Switch } from "./ui";

interface SettingsPanelProps {
  onClose: () => void;
  extractFilter: ExtractFilter;
  onExtractFilter: (v: ExtractFilter) => void;
  radarMode: boolean;
  onRadarMode: (v: boolean) => void;
  followPlayer: boolean;
  onFollowPlayer: (v: boolean) => void;
  mapOpacity: number;
  onMapOpacity: (v: number) => void;
  autoHide: boolean;
  onAutoHide: (v: boolean) => void;
  onSnap: (p: SnapPosition) => void;
  autoDetectMap: boolean;
  onAutoDetectMap: (v: boolean) => void;
  deleteScreenshots: boolean;
  onDeleteScreenshots: (v: boolean) => void;
  logsDir: string;
  onLogsDir: (v: string) => void;
  watchStatus: WatchStatus | null;
  questHistory: QuestHistory | null;
  activeQuestTotal: number;
  position: PlayerPosition | null;
  levelName: string | null;
  dataStatus: string;
  onMock: () => void;
  onSync: () => void;
}

const SNAP_LABELS: Record<SnapPosition, string> = {
  "top-left": "Topo à esquerda",
  top: "Topo",
  "top-right": "Topo à direita",
  left: "Esquerda",
  center: "Centro",
  right: "Direita",
  "bottom-left": "Embaixo à esquerda",
  bottom: "Embaixo",
  "bottom-right": "Embaixo à direita",
};

function profileLabel(mode: string | null) {
  if (!mode) return "";
  return mode.toLowerCase() === "pve" ? " · perfil PvE" : " · perfil PvP";
}

export function SettingsPanel(p: SettingsPanelProps) {
  const [logsDraft, setLogsDraft] = useState(p.logsDir);
  const commitLogs = () => {
    const next = logsDraft.trim();
    setLogsDraft(next);
    if (next !== p.logsDir) p.onLogsDir(next);
  };

  const ws = p.watchStatus;
  const qh = p.questHistory;
  const lastMap = ws?.lastMapId ? mapKeyFromGameId(ws.lastMapId) ?? ws.lastMapId : null;

  return (
    <aside className="panel panel--right" aria-label="Ajustes">
      <div className="panel-head">
        <h2>Ajustes</h2>
        <button type="button" className="icon-btn" onClick={p.onClose} aria-label="Fechar ajustes">
          <IconClose />
        </button>
      </div>

      <div className="panel-body">
        <Section title="Mapa">
          <Field label="Extrações">
            <Segmented
              ariaLabel="Extrações"
              value={p.extractFilter}
              onChange={p.onExtractFilter}
              options={[
                { value: "all", label: "Todas" },
                { value: "pmc", label: "PMC" },
                { value: "scav", label: "Scav" },
                { value: "off", label: "Ocultar" },
              ]}
            />
          </Field>
          <ul className="legend">
            {(Object.keys(EXTRACT_COLORS) as ExtractFaction[]).map((f) => (
              <li key={f}>
                <span className="legend-diamond" style={{ background: EXTRACT_COLORS[f] }} />
                {EXTRACT_LABELS[f]}
              </li>
            ))}
            <li>
              <span className="legend-dot" style={{ background: QUEST_COLOR }} />
              Missão
            </li>
          </ul>
        </Section>

        <Section title="Vista">
          <Field label="Modo">
            <Segmented
              ariaLabel="Modo"
              value={p.radarMode ? "radar" : "map"}
              onChange={(v) => p.onRadarMode(v === "radar")}
              options={[
                { value: "radar", label: "Radar" },
                { value: "map", label: "Mapa" },
              ]}
            />
          </Field>
          <Switch label="Seguir o jogador" checked={p.followPlayer} onChange={p.onFollowPlayer} />
          <label className="field field--slider">
            <span className="field-label">Opacidade</span>
            <input
              type="range"
              min={0.25}
              max={1}
              step={0.05}
              value={p.mapOpacity}
              onChange={(e) => p.onMapOpacity(Number(e.target.value))}
            />
            <span className="field-value">{Math.round(p.mapOpacity * 100)}%</span>
          </label>
        </Section>

        <Section title="Janela">
          <div className="field">
            <span className="field-label">
              Mover para
              <span className="field-hint">Ou arraste pela barra de cima; o canto inferior direito redimensiona.</span>
            </span>
            <div className="snap-grid" role="group" aria-label="Mover janela">
              {SNAP_GRID.map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => p.onSnap(pos)}
                  aria-label={SNAP_LABELS[pos]}
                  title={SNAP_LABELS[pos]}
                />
              ))}
            </div>
          </div>
          <Switch
            label="Esconder controles"
            hint="Só aparecem com o mouse sobre o overlay"
            checked={p.autoHide}
            onChange={p.onAutoHide}
          />
        </Section>

        <Section title="Jogo">
          <Switch
            label="Trocar de mapa sozinho"
            hint="Pelo log do jogo, quando o raid carrega"
            checked={p.autoDetectMap}
            onChange={p.onAutoDetectMap}
          />
          <Switch
            label="Apagar prints depois de ler"
            hint="Remove o arquivo da pasta Screenshots"
            checked={p.deleteScreenshots}
            onChange={p.onDeleteScreenshots}
            danger
          />
          <label className="field field--stack">
            <span className="field-label">Pasta Logs do jogo</span>
            <input
              type="text"
              className="input"
              placeholder="Automático (Battlestate / Steam)"
              value={logsDraft}
              onChange={(e) => setLogsDraft(e.target.value)}
              onBlur={commitLogs}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitLogs();
              }}
              spellCheck={false}
            />
          </label>

          <ul className="status-list">
            <li title={ws?.screenshotsDir ?? undefined}>
              <StatusDot tone={!ws ? "off" : ws.screenshotsDirFound ? "ok" : "warn"} />
              <span className="status-name">Prints</span>
              <span className="status-value">
                {!ws ? "—" : ws.screenshotsDirFound ? "Pasta encontrada" : "Aguardando a pasta Screenshots"}
              </span>
            </li>
            <li title={ws?.logFile ?? ws?.logsDir ?? undefined}>
              <StatusDot tone={!ws ? "off" : ws.logFile ? "ok" : ws.logsDir ? "warn" : "off"} />
              <span className="status-name">Log</span>
              <span className="status-value">
                {!ws
                  ? "—"
                  : ws.logFile
                    ? `Lendo${lastMap ? ` · último mapa: ${lastMap}` : ""}`
                    : ws.logsDir
                      ? "Nenhuma sessão do jogo ainda"
                      : "Pasta Logs não encontrada"}
              </span>
            </li>
            <li>
              <StatusDot tone={!qh ? "off" : qh.scanning ? "busy" : qh.events.length ? "ok" : "off"} />
              <span className="status-name">Missões</span>
              <span className="status-value">
                {!qh
                  ? "—"
                  : qh.scanning
                    ? "Lendo os logs…"
                    : qh.events.length
                      ? `${p.activeQuestTotal} ativas${profileLabel(qh.sessionMode)}`
                      : "Nenhum progresso nos logs"}
              </span>
            </li>
            <li>
              <StatusDot tone={p.position ? "ok" : "off"} />
              <span className="status-name">Posição</span>
              <span className="status-value status-value--mono">
                {p.position
                  ? `${p.position.x.toFixed(0)}, ${p.position.y.toFixed(1)}, ${p.position.z.toFixed(0)} · ${p.position.yaw.toFixed(0)}°${p.levelName ? ` · ${p.levelName}` : ""}`
                  : "Nenhum print ainda"}
              </span>
            </li>
          </ul>
        </Section>
      </div>

      <div className="panel-foot">
        <button type="button" className="btn" onClick={p.onMock} title="Coloca uma posição falsa no mapa atual">
          <IconCamera size={14} /> Simular print
        </button>
        <button type="button" className="btn" onClick={p.onSync} title="Baixa de novo missões, mapas e extrações">
          <IconRefresh size={14} /> Atualizar dados
        </button>
        <span className="panel-foot-status" title={p.dataStatus}>
          {p.dataStatus}
        </span>
      </div>
    </aside>
  );
}
