import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  currentMonitor,
  getCurrentWindow,
  PhysicalPosition,
} from "@tauri-apps/api/window";
import { MapCanvas } from "./components/MapCanvas";
import { formatAge } from "./components/positionAge";
import { ExtractFilter, filterExtracts } from "./data/extracts";
import {
  getImageRect,
  getMapCalibration,
  getMapCenter,
  MAP_CALIBRATIONS,
  mapKeyFromGameId,
  MapPoint,
  mapToWorld,
  resolveMapKey,
  worldToMap,
} from "./data/mapCalibrations";
import { getMapLevels, MapLevels, pickLevel } from "./data/mapLevels";
import {
  isBoolean,
  isNumberIn,
  isOneOf,
  isString,
  usePersistentState,
} from "./hooks/usePersistentState";
import { fetchTarkovData } from "./services/tarkovApi";
import {
  MapExtract,
  MapInfo,
  MapMarker,
  PlayerPosition,
  TaskInfo,
} from "./types";
import "./App.css";

type WindowPreset =
  | "top-left"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-right";

const WINDOW_PRESETS: WindowPreset[] = [
  "top-left",
  "top-right",
  "center",
  "bottom-left",
  "bottom-right",
];

/** Evento `map-detected` do Rust (game_logs.rs). */
interface MapDetectedEvent {
  gameId: string;
  source: "location" | "scene";
  /** true = lido do log já existente ao abrir o app (último raid), não um raid novo. */
  initial: boolean;
}

/** Retorno de `get_watch_status`. */
interface WatchStatus {
  screenshotsDir: string | null;
  screenshotsDirFound: boolean;
  logsDir: string | null;
  logFile: string | null;
  lastMapId: string | null;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 6;

const FALLBACK_MAPS: MapInfo[] = [
  { name: "Customs", normalizedName: "customs" },
  { name: "Woods", normalizedName: "woods" },
  { name: "Interchange", normalizedName: "interchange" },
  { name: "Reserve", normalizedName: "reserve" },
  { name: "Shoreline", normalizedName: "shoreline" },
  { name: "Lighthouse", normalizedName: "lighthouse" },
  { name: "Streets of Tarkov", normalizedName: "streets-of-tarkov" },
  { name: "Ground Zero", normalizedName: "ground-zero" },
  { name: "Factory", normalizedName: "factory" },
  { name: "Labs", normalizedName: "labs" },
];

// IDs de mapa da BSG, conferidos com a API do tarkov.dev (json.tarkov.dev/regular/maps).
const BSG_MAP_ID_TO_NORM: Record<string, string> = {
  "56f40101d2720b2a4d8b45d6": "customs",
  "5704e3c2d2720bac5b8b4567": "woods",
  "5714dbc024597771384a510d": "interchange",
  "5704e5fad2720bc05b8b4567": "reserve",
  "5704e554d2720bac5b8b456e": "shoreline",
  "5704e4dad2720bb55b8b4567": "lighthouse",
  "5714dc692459777137212e12": "streets-of-tarkov",
  "653e6760052c01c1c805532f": "ground-zero",
  "65b8d6f5cdde2479cb2a3125": "ground-zero",
  "55f2d3fd4bdc2d5f408b4567": "factory",
  "59fc81d786f774390775787e": "factory",
  "5b0fc42d86f7744a585f9105": "labs",
};

/** viewOffset que coloca o ponto do mapa `p` no centro da vista. */
function offsetToCenter(p: MapPoint) {
  return { x: -p.x, y: -p.y };
}

/** viewOffset que coloca a posição (x, z) do jogo no centro da vista. */
function offsetToCenterWorld(mapKey: string, x: number, z: number) {
  return offsetToCenter(worldToMap(getMapCalibration(mapKey), x, z));
}

/** Altura do mock: 0 se isso já for o térreo do mapa, senão logo dentro do intervalo do térreo. */
function mockHeight(levels: MapLevels | null | undefined): number {
  const range = levels?.heightRange;
  if (!range) return 0;
  const [lo, hi] = range;
  if (0 < lo) return lo + 0.5;
  if (0 >= hi) return hi - 0.5;
  return 0;
}

function normalizeMapKey(value?: string): string {
  if (!value) return "";
  const trimmed = value.trim().toLowerCase();
  if (BSG_MAP_ID_TO_NORM[trimmed]) {
    return BSG_MAP_ID_TO_NORM[trimmed];
  }
  return trimmed.replace(/[^a-z0-9]/g, "");
}

function extractTaskMarkers(
  task: TaskInfo | null,
  selectedMap: string
): MapMarker[] {
  if (!task) return [];
  const target = normalizeMapKey(selectedMap);
  const markers: MapMarker[] = [];

  (task.objectives ?? []).forEach((obj, idx) => {
    const baseLabel = obj.description || `Objetivo ${idx + 1}`;

    (obj.zones ?? []).forEach((zone, zIdx) => {
      const zoneMapKey = normalizeMapKey(
        zone.map?.normalizedName ?? zone.map?.name
      );
      if (zoneMapKey && zoneMapKey !== target) return;

      if (zone.position) {
        markers.push({
          id: `${task.id ?? task.name}-z-${idx}-${zIdx}`,
          label: baseLabel,
          x: zone.position.x,
          z: zone.position.z,
          mapNormalizedName: zone.map?.normalizedName,
        });
      }
    });

    (obj.possibleLocations ?? []).forEach((loc, lIdx) => {
      const locMapKey = normalizeMapKey(
        loc.map?.normalizedName ?? loc.map?.name
      );
      if (locMapKey && locMapKey !== target) return;

      (loc.positions ?? []).forEach((pos, pIdx) => {
        markers.push({
          id: `${task.id ?? task.name}-l-${idx}-${lIdx}-${pIdx}`,
          label: baseLabel,
          x: pos.x,
          z: pos.z,
          mapNormalizedName: loc.map?.normalizedName,
        });
      });
    });
  });

  return markers;
}

function App() {
  const [position, setPosition] = useState<PlayerPosition | null>(null);
  /** Date.now() de quando a posição atual chegou. */
  const [positionAt, setPositionAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [maps, setMaps] = useState<MapInfo[]>([]);
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const [extracts, setExtracts] = useState<Record<string, MapExtract[]>>({});
  const [status, setStatus] = useState<string>("A inicializar...");
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const [hudOpen, setHudOpen] = useState(false);
  const [clickThrough, setClickThrough] = useState(false);
  const [watchStatus, setWatchStatus] = useState<WatchStatus | null>(null);

  // Preferências que sobrevivem a reinícios.
  const [selectedMap, setSelectedMap] = usePersistentState("map", "customs", isString);
  const [mapOpacity, setMapOpacity] = usePersistentState("opacity", 0.88, isNumberIn(0.25, 1));
  const [zoom, setZoom] = usePersistentState("zoom", 1.35, isNumberIn(MIN_ZOOM, MAX_ZOOM));
  const [followPlayer, setFollowPlayer] = usePersistentState("follow", false, isBoolean);
  const [radarMode, setRadarMode] = usePersistentState("radar", true, isBoolean);
  const [windowPreset, setWindowPreset] = usePersistentState<WindowPreset>(
    "windowPreset",
    "top-left",
    isOneOf(...WINDOW_PRESETS)
  );
  const [extractFilter, setExtractFilter] = usePersistentState<ExtractFilter>(
    "extracts",
    "all",
    isOneOf("all", "pmc", "scav", "off")
  );
  const [autoDetectMap, setAutoDetectMap] = usePersistentState("autoMap", true, isBoolean);
  const [deleteScreenshots, setDeleteScreenshots] = usePersistentState(
    "deleteScreenshots",
    false,
    isBoolean
  );
  const [logsDir, setLogsDir] = usePersistentState("logsDir", "", isString);
  const [logsDirDraft, setLogsDirDraft] = useState(logsDir);

  const [questDrawerOpen, setQuestDrawerOpen] = useState<boolean>(false);
  const [taskQuery, setTaskQuery] = useState<string>("");
  const [selectedTaskKey, setSelectedTaskKey] = useState<string>("");

  const followPlayerRef = useRef(followPlayer);
  followPlayerRef.current = followPlayer;
  const selectedMapRef = useRef(selectedMap);
  selectedMapRef.current = selectedMap;
  const positionRef = useRef(position);
  positionRef.current = position;
  const autoDetectMapRef = useRef(autoDetectMap);
  autoDetectMapRef.current = autoDetectMap;

  const mapOptions: MapInfo[] = useMemo(() => {
    const list = maps.length > 0 ? maps : FALLBACK_MAPS;
    // Um mapa detetado no log (ex.: Terminal) pode não estar na lista da API.
    if (list.some((m) => (m.normalizedName || m.name) === selectedMap)) return list;
    return [...list, { name: selectedMap, normalizedName: selectedMap }];
  }, [maps, selectedMap]);

  useEffect(() => {
    const unlistenPosition = listen<PlayerPosition>("player-position", (event) => {
      setPosition(event.payload);
      const at = Date.now();
      setPositionAt(at);
      setNow(at);
      if (followPlayerRef.current) {
        setViewOffset(
          offsetToCenterWorld(
            selectedMapRef.current,
            event.payload.x,
            event.payload.z
          )
        );
      }
      setStatus(`Posição atualizada (${event.payload.filename ?? "evento"})`);
    });

    const onMapDetected = ({ gameId, initial }: Pick<MapDetectedEvent, "gameId" | "initial">) => {
      if (!autoDetectMapRef.current) return;
      const key = mapKeyFromGameId(gameId);
      if (!key) {
        setStatus(`Mapa do jogo sem planta aqui: ${gameId}`);
        return;
      }
      if (key !== resolveMapKey(selectedMapRef.current)) {
        setSelectedMap(key);
        // A posição era de outro mapa: no novo ela cairia num lugar sem sentido.
        setPosition(null);
        setPositionAt(null);
      }
      setStatus(
        initial ? `Último mapa no log: ${key}` : `Mapa detetado no log: ${key}`
      );
    };

    const unlistenMap = listen<MapDetectedEvent>("map-detected", (event) =>
      onMapDetected(event.payload)
    );

    // A leitura inicial do log pode ter acontecido antes desta escuta existir.
    unlistenMap
      .then(() => invoke<WatchStatus>("get_watch_status"))
      .then((s) => {
        if (s.lastMapId) onMapDetected({ gameId: s.lastMapId, initial: true });
      })
      .catch(() => {});

    const unlistenClickThrough = listen<boolean>("click-through-changed", (event) => {
      setClickThrough(event.payload);
    });

    void loadData();

    return () => {
      unlistenPosition.then((u) => u());
      unlistenMap.then((u) => u());
      unlistenClickThrough.then((u) => u());
    };
  }, []);

  // A janela não tem bordas para arrastar: a posição dela é o preset salvo.
  useEffect(() => {
    void applyWindowPreset(windowPreset, false);
  }, []);

  useEffect(() => {
    invoke("configure_watchers", {
      deleteScreenshots,
      logsDir: logsDir.trim() || null,
    }).catch((err) => console.error("Erro no configure_watchers:", err));
  }, [deleteScreenshots, logsDir]);

  // Relógio para a idade da posição; só corre enquanto há uma posição.
  useEffect(() => {
    if (positionAt === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, [positionAt]);

  // Estado dos watchers, só enquanto o HUD está aberto.
  useEffect(() => {
    if (!hudOpen) return;
    let cancelled = false;
    const refresh = () =>
      invoke<WatchStatus>("get_watch_status")
        .then((s) => {
          if (!cancelled) setWatchStatus(s);
        })
        .catch(() => {});
    void refresh();
    const id = window.setInterval(refresh, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [hudOpen]);

  const positionAgeSec =
    positionAt === null ? null : Math.max(0, (now - positionAt) / 1000);

  // Cada mapa tem a sua própria origem, então ao trocar de mapa a vista é recentrada.
  useEffect(() => {
    const pos = positionRef.current;
    if (pos && followPlayerRef.current) {
      setViewOffset(offsetToCenterWorld(selectedMap, pos.x, pos.z));
    } else {
      setViewOffset(offsetToCenter(getMapCenter(getMapCalibration(selectedMap))));
    }
  }, [selectedMap]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "h") {
        setHudOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setHudOpen(false);
        setQuestDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  async function loadData() {
    try {
      setStatus("A carregar dados da API Tarkov...");
      const data = await fetchTarkovData();
      const validMaps = data.maps.length > 0 ? data.maps : FALLBACK_MAPS;
      setMaps(validMaps);
      setTasks(data.tasks);
      setExtracts(data.extracts);

      setSelectedMap((current) => {
        const currentKey = normalizeMapKey(current);
        const exists = validMaps.some(
          (m) => normalizeMapKey(m.normalizedName ?? m.name) === currentKey
        );
        // Mapas com planta continuam válidos mesmo fora da lista da API.
        if (exists || MAP_CALIBRATIONS[resolveMapKey(current)]) return current;
        const customs = validMaps.find(
          (m) => normalizeMapKey(m.normalizedName ?? m.name) === "customs"
        );
        return (
          customs?.normalizedName ||
          validMaps[0]?.normalizedName ||
          "customs"
        );
      });

      const detail = data.error ? ` — ${data.error}` : "";
      setStatus(
        `API [${data.source}]: ${validMaps.length} mapas, ${data.tasks.length} missões${detail}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("Erro ao carregar API:", err);
      setStatus(`Erro API: ${msg || "desconhecido"}`);
    }
  }

  const filteredTasks = useMemo(() => {
    const query = taskQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (!query) return true;
      const trader = task.trader?.name?.toLowerCase() ?? "";
      return (
        task.name.toLowerCase().includes(query) || trader.includes(query)
      );
    });
  }, [tasks, taskQuery]);

  const activeTask = useMemo(() => {
    if (!selectedTaskKey) return null;
    return (
      tasks.find((t, i) => (t.id ?? `${t.name}-${i}`) === selectedTaskKey) ?? null
    );
  }, [tasks, selectedTaskKey]);

  // Andar do jogador pela altura (y) do screenshot; null = térreo.
  const activeLevel = useMemo(() => {
    const levels = getMapLevels(selectedMap);
    if (!position || !levels) return null;
    return pickLevel(levels, position.x, position.y, position.z);
  }, [position, selectedMap]);

  const activeMarkers = useMemo(
    () => extractTaskMarkers(activeTask, selectedMap),
    [activeTask, selectedMap]
  );

  const visibleExtracts = useMemo(
    () => filterExtracts(extracts[resolveMapKey(selectedMap)], extractFilter),
    [extracts, selectedMap, extractFilter]
  );

  async function applyWindowPreset(preset: WindowPreset, announce = true) {
    setWindowPreset(preset);
    try {
      const win = getCurrentWindow();
      const monitor = await currentMonitor();
      const winSize = await win.outerSize();
      const margin = 16;

      if (!monitor) {
        setStatus("Monitor não detetado para posicionar janela.");
        return;
      }

      const workPos = monitor.position;
      const workSize = monitor.size;

      let targetX = workPos.x + margin;
      let targetY = workPos.y + margin;

      if (preset === "top-right") {
        targetX = workPos.x + workSize.width - winSize.width - margin;
        targetY = workPos.y + margin;
      } else if (preset === "center") {
        targetX = workPos.x + Math.round((workSize.width - winSize.width) / 2);
        targetY = workPos.y + Math.round((workSize.height - winSize.height) / 2);
      } else if (preset === "bottom-left") {
        targetX = workPos.x + margin;
        targetY = workPos.y + workSize.height - winSize.height - margin;
      } else if (preset === "bottom-right") {
        targetX = workPos.x + workSize.width - winSize.width - margin;
        targetY = workPos.y + workSize.height - winSize.height - margin;
      }

      await win.setPosition(new PhysicalPosition(targetX, targetY));
      if (announce) setStatus(`Janela movida para ${preset}`);
    } catch (err) {
      console.error("Erro ao mover janela:", err);
      setStatus(`Erro ao mover janela: ${String(err)}`);
    }
  }

  const commitLogsDir = () => {
    const next = logsDirDraft.trim();
    setLogsDirDraft(next);
    if (next !== logsDir) setLogsDir(next);
  };

  const handleResetView = () => {
    if (position) {
      setViewOffset(offsetToCenterWorld(selectedMap, position.x, position.z));
    } else {
      setViewOffset(offsetToCenter(getMapCenter(getMapCalibration(selectedMap))));
    }
    setZoom(radarMode ? 1.5 : 1);
  };

  const zoomBy = (factor: number) =>
    setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * factor)));

  const handleFocusFirstMarker = () => {
    if (activeMarkers.length === 0) return;
    const first = activeMarkers[0];
    setFollowPlayer(false);
    setViewOffset(offsetToCenterWorld(selectedMap, first.x, first.z));
  };

  // Simula um screenshot perto do centro do mapa selecionado (com um desvio aleatório).
  const handleMock = async () => {
    try {
      const cal = getMapCalibration(selectedMap);
      const rect = getImageRect(cal);
      const center = getMapCenter(cal);
      const jitter = () => (Math.random() - 0.5) * 0.4;
      const world = mapToWorld(cal, {
        x: center.x + jitter() * rect.width,
        y: center.y + jitter() * rect.height,
      });
      const y = mockHeight(getMapLevels(selectedMap));
      await invoke<string>("create_mock_screenshot", { x: world.x, y, z: world.z });
    } catch (err) {
      console.error("Erro no create_mock_screenshot:", err);
      setStatus(`Erro no mock: ${String(err)}`);
    }
  };

  return (
    <div className={`overlay-root ${radarMode ? "is-radar" : "is-full"}`}>
      <div className="hud-corner-triggers">
        <button
          className={`hud-chip ${hudOpen ? "is-active" : ""}`}
          onClick={() => setHudOpen((v) => !v)}
          title="Atalho: H"
        >
          {hudOpen ? "Fechar HUD" : "HUD"}
        </button>
        <button
          className={`hud-chip ${questDrawerOpen ? "is-active" : ""}`}
          onClick={() => setQuestDrawerOpen((o) => !o)}
        >
          Missões
        </button>
        {clickThrough && (
          <span
            className="hud-chip hud-chip--passive"
            title="Os cliques passam para o jogo. F9 volta a deixar mexer no overlay."
          >
            Click-through · F9
          </span>
        )}
      </div>

      {hudOpen && (
        <header className="hud-popover">
          <div className="hud-row">
            <button
              className={`hud-btn ${radarMode ? "is-active" : ""}`}
              onClick={() => setRadarMode((v) => !v)}
            >
              {radarMode ? "Radar" : "Mapa"}
            </button>
            <button
              className={`hud-btn ${followPlayer ? "is-active" : ""}`}
              onClick={() => setFollowPlayer((v) => !v)}
            >
              {followPlayer ? "Seguir ON" : "Seguir OFF"}
            </button>
            <button className="hud-btn" onClick={handleResetView}>
              Centralizar
            </button>
          </div>

          <div className="hud-row">
            <select
              className="hud-select"
              value={selectedMap}
              onChange={(e) => setSelectedMap(e.target.value)}
            >
              {mapOptions.map((m) => (
                <option
                  key={m.normalizedName || m.name}
                  value={m.normalizedName || m.name}
                >
                  {m.name}
                </option>
              ))}
            </select>

            <select
              className="hud-select"
              value={windowPreset}
              onChange={(e) => applyWindowPreset(e.target.value as WindowPreset)}
              title="Posição da janela"
            >
              <option value="top-left">Topo Esq.</option>
              <option value="top-right">Topo Dir.</option>
              <option value="center">Centro</option>
              <option value="bottom-left">Baixo Esq.</option>
              <option value="bottom-right">Baixo Dir.</option>
            </select>
          </div>

          <label className="hud-opacity">
            <span>Opacidade {Math.round(mapOpacity * 100)}%</span>
            <input
              type="range"
              min={0.25}
              max={1}
              step={0.05}
              value={mapOpacity}
              onChange={(e) => setMapOpacity(Number(e.target.value))}
            />
          </label>

          <div className="hud-row">
            <button className="hud-btn" onClick={() => zoomBy(1.2)}>
              Zoom +
            </button>
            <button className="hud-btn" onClick={() => zoomBy(1 / 1.2)}>
              Zoom -
            </button>
            <button className="hud-btn" onClick={handleMock}>
              Mock
            </button>
            <button className="hud-btn" onClick={() => void loadData()}>
              Sync
            </button>
          </div>

          <div className="hud-row">
            <select
              className="hud-select"
              value={extractFilter}
              onChange={(e) => setExtractFilter(e.target.value as ExtractFilter)}
              title="Extrações e transits no mapa"
            >
              <option value="all">Extrações: todas</option>
              <option value="pmc">Extrações: PMC</option>
              <option value="scav">Extrações: Scav</option>
              <option value="off">Extrações: ocultas</option>
            </select>
            <button
              className={`hud-btn ${autoDetectMap ? "is-active" : ""}`}
              onClick={() => setAutoDetectMap((v) => !v)}
              title="Troca o mapa sozinho quando o log do jogo mostra o raid a carregar"
            >
              {autoDetectMap ? "Auto-mapa ON" : "Auto-mapa OFF"}
            </button>
          </div>

          <div className="hud-section">
            <button
              className={`hud-btn ${deleteScreenshots ? "is-active is-danger" : ""}`}
              onClick={() => setDeleteScreenshots((v) => !v)}
              title="Apaga cada screenshot do jogo depois de ler a posição do nome do arquivo"
            >
              {deleteScreenshots ? "Apagar prints após ler: ON" : "Apagar prints após ler: OFF"}
            </button>
            <input
              type="text"
              className="hud-input"
              placeholder="Pasta Logs do jogo (vazio = automático)"
              value={logsDirDraft}
              onChange={(e) => setLogsDirDraft(e.target.value)}
              onBlur={commitLogsDir}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitLogsDir();
              }}
              spellCheck={false}
            />
          </div>

          <div className="hud-meta">
            <span>
              {position
                ? `X ${position.x.toFixed(0)} · Y ${position.y.toFixed(1)} · Z ${position.z.toFixed(0)} · ${position.yaw.toFixed(0)}° · ${activeLevel?.name ?? "Térreo"}`
                : "Sem posição · F9 click-through"}
              {positionAgeSec !== null && ` · há ${formatAge(positionAgeSec)}`}
            </span>
            {watchStatus && (
              <>
                <span
                  className={watchStatus.screenshotsDirFound ? "" : "hud-warn"}
                  title={watchStatus.screenshotsDir ?? undefined}
                >
                  Prints:{" "}
                  {watchStatus.screenshotsDirFound
                    ? "pasta encontrada"
                    : "a aguardar a pasta Screenshots"}
                </span>
                <span
                  className={watchStatus.logFile ? "" : "hud-warn"}
                  title={watchStatus.logFile ?? watchStatus.logsDir ?? undefined}
                >
                  Log:{" "}
                  {watchStatus.logFile
                    ? `a ler${watchStatus.lastMapId ? ` · último mapa ${mapKeyFromGameId(watchStatus.lastMapId) ?? watchStatus.lastMapId}` : ""}`
                    : watchStatus.logsDir
                      ? "sem log de sessão ainda"
                      : "pasta Logs não encontrada"}
                </span>
              </>
            )}
            <span className="hud-status-line">{status}</span>
          </div>
        </header>
      )}

      {questDrawerOpen && (
        <aside className="quest-drawer">
          <div className="quest-drawer-head">
            <strong>Missões ({filteredTasks.length})</strong>
            {activeTask && (
              <button
                className="hud-btn hud-btn--sm"
                onClick={() => setSelectedTaskKey("")}
              >
                Limpar
              </button>
            )}
          </div>

          <input
            type="text"
            className="quest-search"
            placeholder="Buscar missão ou trader..."
            value={taskQuery}
            onChange={(e) => setTaskQuery(e.target.value)}
          />

          {activeTask && (
            <div className="quest-active-card">
              <div className="quest-active-title">{activeTask.name}</div>
              <div className="quest-active-meta">
                {activeMarkers.length > 0
                  ? `${activeMarkers.length} ponto(s) no mapa`
                  : "Sem coordenadas neste payload"}
              </div>
              {activeMarkers.length > 0 && (
                <button
                  className="hud-btn hud-btn--sm"
                  onClick={handleFocusFirstMarker}
                >
                  Focar objetivo
                </button>
              )}
            </div>
          )}

          <div className="quest-list">
            {filteredTasks.slice(0, 150).map((task, idx) => {
              const key = task.id ?? `${task.name}-${idx}`;
              const isSelected = key === selectedTaskKey;
              return (
                <button
                  key={key}
                  onClick={() => setSelectedTaskKey(isSelected ? "" : key)}
                  className={`quest-item ${isSelected ? "is-selected" : ""}`}
                >
                  <div className="quest-item-title">{task.name}</div>
                  {task.trader?.name && (
                    <div className="quest-item-trader">{task.trader.name}</div>
                  )}
                </button>
              );
            })}
            {filteredTasks.length === 0 && (
              <div className="quest-empty">
                Nenhuma missão encontrada para esse filtro.
              </div>
            )}
          </div>
        </aside>
      )}

      <MapCanvas
        position={position}
        viewOffset={viewOffset}
        onViewOffsetChange={setViewOffset}
        zoom={zoom}
        onZoomChange={setZoom}
        onManualPan={() => setFollowPlayer(false)}
        mapNormalizedName={selectedMap}
        mapOpacity={mapOpacity}
        markers={activeMarkers}
        extracts={visibleExtracts}
        radarMode={radarMode}
        level={activeLevel}
        positionAgeSec={positionAgeSec}
      />
    </div>
  );
}

export default App;