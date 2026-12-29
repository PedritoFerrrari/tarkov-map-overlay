import { objectiveMapKeys, QuestFilter, QuestListItem, QuestMarker, QuestState } from "../data/quests";
import { resolveMapKey } from "../data/mapCalibrations";
import type { TaskInfo } from "../types";
import { IconClose, IconSearch, IconTarget } from "./icons";
import { Segmented, Switch } from "./ui";

/** A lista completa tem ~500 missões; acima disto pede para usar a busca. */
const MAX_ITEMS = 150;

interface QuestPanelProps {
  onClose: () => void;
  items: QuestListItem[];
  counts: Record<QuestFilter, number>;
  filter: QuestFilter;
  onFilter: (f: QuestFilter) => void;
  query: string;
  onQuery: (q: string) => void;
  selectedKey: string;
  onSelect: (key: string) => void;
  showActiveOnMap: boolean;
  onShowActiveOnMap: (v: boolean) => void;
  mapKey: string;
  mapName: string;
  /** Andar do jogador (nome; null = térreo). */
  currentFloor: string | null;
  /** Pontos da missão aberta neste mapa. */
  selectedMarkers: QuestMarker[];
  onFocusMarker: (m: QuestMarker) => void;
  onSetActive: (key: string, active: boolean) => void;
  logsHaveProgress: boolean;
  scanning: boolean;
}

const STATE_BADGE: Partial<Record<QuestState, { text: string; className: string }>> = {
  active: { text: "Ativa", className: "badge--active" },
  finished: { text: "Concluída", className: "badge--done" },
  failed: { text: "Falhou", className: "badge--failed" },
};

function mapNames(task: TaskInfo): string {
  const names = new Map<string, string>();
  const add = (m?: { name: string; normalizedName?: string } | null) => {
    if (m?.normalizedName) names.set(resolveMapKey(m.normalizedName), m.name);
  };
  add(task.map);
  for (const o of task.objectives ?? []) o.maps?.forEach(add);
  const list = [...names.values()];
  return list.length > 3 ? `${list.slice(0, 3).join(", ")} +${list.length - 3}` : list.join(", ");
}

function EmptyState({ filter, query, logsHaveProgress, scanning, mapName, onFilter }: {
  filter: QuestFilter;
  query: string;
  logsHaveProgress: boolean;
  scanning: boolean;
  mapName: string;
  onFilter: (f: QuestFilter) => void;
}) {
  if (query.trim()) {
    return <p className="empty">Nada encontrado para “{query.trim()}”.</p>;
  }
  if (filter === "active") {
    if (scanning) return <p className="empty">Lendo o progresso nos logs do jogo…</p>;
    return (
      <div className="empty">
        <p>
          {logsHaveProgress
            ? "Nenhuma missão ativa."
            : "Nenhum progresso de missões encontrado nos logs do jogo."}
        </p>
        <p className="empty-hint">
          As missões aceitas aparecem aqui sozinhas enquanto o jogo roda. Também dá para marcar uma
          missão como ativa abrindo-a na lista.
        </p>
        <button type="button" className="btn" onClick={() => onFilter("map")}>
          Ver missões de {mapName}
        </button>
      </div>
    );
  }
  if (filter === "map") return <p className="empty">Nenhuma missão com objetivos em {mapName}.</p>;
  return <p className="empty">Nenhuma missão carregada.</p>;
}

export function QuestPanel(p: QuestPanelProps) {
  const target = resolveMapKey(p.mapKey);
  const shown = p.items.slice(0, MAX_ITEMS);

  return (
    <aside className="panel panel--left" aria-label="Missões">
      <div className="panel-head">
        <h2>Missões</h2>
        <button type="button" className="icon-btn" onClick={p.onClose} aria-label="Fechar missões">
          <IconClose />
        </button>
      </div>

      <div className="panel-tools">
        <Segmented
          ariaLabel="Filtro de missões"
          full
          value={p.filter}
          onChange={p.onFilter}
          options={[
            { value: "active", label: <>Ativas <span className="count">{p.counts.active}</span></> },
            { value: "map", label: <>Neste mapa <span className="count">{p.counts.map}</span></> },
            { value: "all", label: <>Todas <span className="count">{p.counts.all}</span></> },
          ]}
        />
        <label className="search">
          <IconSearch size={14} />
          <input
            type="text"
            placeholder="Buscar missão ou trader"
            value={p.query}
            onChange={(e) => p.onQuery(e.target.value)}
            spellCheck={false}
          />
          {p.query && (
            <button type="button" className="search-clear" onClick={() => p.onQuery("")} aria-label="Limpar busca">
              <IconClose size={12} />
            </button>
          )}
        </label>
        <Switch
          label="Mostrar as ativas no mapa"
          checked={p.showActiveOnMap}
          onChange={p.onShowActiveOnMap}
        />
      </div>

      <div className="panel-body panel-body--list">
        {shown.length === 0 && (
          <EmptyState
            filter={p.filter}
            query={p.query}
            logsHaveProgress={p.logsHaveProgress}
            scanning={p.scanning}
            mapName={p.mapName}
            onFilter={p.onFilter}
          />
        )}

        {shown.map((item) => {
          const open = item.key === p.selectedKey;
          // Na aba "Ativas" todas seriam "Ativa": o selo só aparece nas outras.
          const badge = p.filter === "active" ? undefined : STATE_BADGE[item.state];
          return (
            <article key={item.key} className={`quest-card ${open ? "is-open" : ""} ${item.onMap ? "" : "is-elsewhere"}`}>
              <button
                type="button"
                className="quest-card-head"
                onClick={() => p.onSelect(open ? "" : item.key)}
                aria-expanded={open}
              >
                <span className="quest-card-title">{item.task.name}</span>
                {badge && <span className={`badge ${badge.className}`}>{badge.text}</span>}
                <span className="quest-card-meta">
                  {[item.task.trader?.name, mapNames(item.task)].filter(Boolean).join(" · ")}
                </span>
              </button>

              {open && (
                <div className="quest-card-body">
                  <ul className="objectives">
                    {(item.task.objectives ?? []).map((o, idx) => {
                      const marker = p.selectedMarkers.find((m) => m.objectiveId === (o.id ?? String(idx)));
                      const keys = objectiveMapKeys(o);
                      const elsewhere = keys.size > 0 && !keys.has(target);
                      const otherFloor =
                        marker && marker.level !== undefined && marker.level !== p.currentFloor;
                      return (
                        <li key={o.id ?? idx} className={elsewhere ? "is-elsewhere" : ""}>
                          <span className="objective-bullet" />
                          <span className="objective-text">
                            {o.description}
                            <span className="objective-tags">
                              {o.optional && <span className="tag">Opcional</span>}
                              {otherFloor && <span className="tag tag--floor">{marker.level ?? "Térreo"}</span>}
                              {elsewhere && <span className="tag">Outro mapa</span>}
                            </span>
                          </span>
                          {marker && (
                            <button
                              type="button"
                              className="link-btn"
                              onClick={() => p.onFocusMarker(marker)}
                              title="Centralizar o mapa neste objetivo"
                            >
                              <IconTarget size={13} /> Ver
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="quest-card-actions">
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => p.onSetActive(item.key, item.state !== "active")}
                    >
                      {item.state === "active" ? "Remover das ativas" : "Marcar como ativa"}
                    </button>
                  </div>
                </div>
              )}
            </article>
          );
        })}

        {p.items.length > MAX_ITEMS && (
          <p className="empty empty--small">
            Mostrando {MAX_ITEMS} de {p.items.length}. Use a busca para achar outras.
          </p>
        )}
      </div>
    </aside>
  );
}
