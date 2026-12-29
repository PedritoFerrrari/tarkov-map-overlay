import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MapCanvas } from "./components/MapCanvas";
import { MapControls } from "./components/MapControls";
import { QuestPanel } from "./components/QuestPanel";
import { SettingsPanel } from "./components/SettingsPanel";
import { PanelId, TopBar } from "./components/TopBar";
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
  isQuestOverrides,
  listQuests,
  QuestFilter,
  QuestMarker,
  questMarkers,
  QuestOverride,
  questStates,
  taskKey,
} from "./data/quests";
import {
  isBoolean,
  isNumberIn,
  isOneOf,
  isString,
  usePersistentState,
} from "./hooks/usePersistentState";
import { useQuestHistory } from "./hooks/useQuestHistory";
import { fetchTarkovData } from "./services/tarkovApi";
import { snapWindow, SnapPosition, startWindowResize } from "./services/windowControls";
import type { MapExtract, MapInfo, PlayerPosition, TaskInfo, WatchStatus } from "./types";
import "./App.css";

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

/** Evento `map-detected` do Rust (game_logs.rs). */
interface MapDetectedEvent {
  gameId: string;
  source: "location" | "scene";
  /** true = lido do log já existente ao abrir o app (último raid), não um raid novo. */
  initial: boolean;
}

interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 6;
const TOAST_MS = 3500;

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

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && !!target.closest("input, textarea, select");
}

function App() {
  const [position, setPosition] = useState<PlayerPosition | null>(null);
  /** Date.now() de quando a posição atual chegou. */
  const [positionAt, setPositionAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [maps, setMaps] = useState<MapInfo[]>([]);
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const [extracts, setExtracts] = useState<Record<string, MapExtract[]>>({});
  const [dataStatus, setDataStatus] = useState("Carregando dados do tarkov.dev…");
  const [toast, setToast] = useState<Toast | null>(null);
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const [openPanel, setOpenPanel] = useState<PanelId | null>(null);
  const [clickThrough, setClickThrough] = useState(false);
  const [watchStatus, setWatchStatus] = useState<WatchStatus | null>(null);
  const [taskQuery, setTaskQuery] = useState("");
  const [selectedTaskKey, setSelectedTaskKey] = useState("");
  const questHistory = useQuestHistory();

  // Preferências que sobrevivem a reinícios.
  const [selectedMap, setSelectedMap] = usePersistentState("map", "customs", isString);
  const [mapOpacity, setMapOpacity] = usePersistentState("opacity", 0.88, isNumberIn(0.25, 1));
  const [zoom, setZoom] = usePersistentState("zoom", 1.35, isNumberIn(MIN_ZOOM, MAX_ZOOM));
  const [followPlayer, setFollowPlayer] = usePersistentState("follow", false, isBoolean);
  const [radarMode, setRadarMode] = usePersistentState("radar", true, isBoolean);
  const [autoHide, setAutoHide] = usePersistentState("autoHide", true, isBoolean);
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
  const [questFilter, setQuestFilter] = usePersistentState<QuestFilter>(
    "questFilter",
    "active",
    isOneOf("active", "map", "all")
  );
  const [questOverrides, setQuestOverrides] = usePersistentState<Record<string, QuestOverride>>(
    "questOverrides",
    {},
    isQuestOverrides
  );
  const [showActiveQuests, setShowActiveQuests] = usePersistentState(
    "showActiveQuests",
    true,
    isBoolean
  );

  const followPlayerRef = useRef(followPlayer);
  followPlayerRef.current = followPlayer;
  const selectedMapRef = useRef(selectedMap);
  selectedMapRef.current = selectedMap;
  const positionRef = useRef(position);
  positionRef.current = position;
  const autoDetectMapRef = useRef(autoDetectMap);
  autoDetectMapRef.current = autoDetectMap;

  const notify = useCallback((text: string, tone: Toast["tone"] = "info") => {
    setToast({ id: Date.now() + Math.random(), text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(id);
  }, [toast]);

  const mapOptions: MapInfo[] = useMemo(() => {
    const list = maps.length > 0 ? maps : FALLBACK_MAPS;
    // Um mapa detectado no log (ex.: Terminal) pode não estar na lista da API.
    if (list.some((m) => (m.normalizedName || m.name) === selectedMap)) return list;
    return [...list, { name: selectedMap, normalizedName: selectedMap }];
  }, [maps, selectedMap]);

  const mapName =
    mapOptions.find((m) => (m.normalizedName || m.name) === selectedMap)?.name ?? selectedMap;

  async function loadData(manual = false) {
    setDataStatus("Carregando dados do tarkov.dev…");
    const data = await fetchTarkovData();
    const validMaps = data.maps.length > 0 ? data.maps : FALLBACK_MAPS;
    setMaps(validMaps);
    setTasks(data.tasks);
    setExtracts(data.extracts);
    setSelectedMap((current) => {
      const exists = validMaps.some((m) => (m.normalizedName || m.name) === current);
      // Mapas com planta continuam válidos mesmo fora da lista da API.
      if (exists || MAP_CALIBRATIONS[resolveMapKey(current)]) return current;
      return "customs";
    });

    const source =
      data.source === "network" ? "tarkov.dev" : data.source === "cache" ? "cache local" : "sem dados";
    setDataStatus(`${data.tasks.length} missões · ${source}`);
    if (data.error) {
      notify(
        data.source === "cache"
          ? "Sem conexão com o tarkov.dev: usando os dados salvos."
          : `Não foi possível carregar os dados: ${data.error}`,
        "error"
      );
    } else if (manual) {
      notify("Dados atualizados.");
    }
  }

  useEffect(() => {
    const unlistenPosition = listen<PlayerPosition>("player-position", (event) => {
      setPosition(event.payload);
      const at = Date.now();
      setPositionAt(at);
      setNow(at);
      if (followPlayerRef.current) {
        setViewOffset(
          offsetToCenterWorld(selectedMapRef.current, event.payload.x, event.payload.z)
        );
      }
    });

    const onMapDetected = ({ gameId, initial }: Pick<MapDetectedEvent, "gameId" | "initial">) => {
      if (!autoDetectMapRef.current) return;
      const key = mapKeyFromGameId(gameId);
      if (!key) {
        if (!initial) notify(`Mapa sem planta no overlay: ${gameId}`);
        return;
      }
      if (key !== resolveMapKey(selectedMapRef.current)) {
        setSelectedMap(key);
        // A posição era de outro mapa: no novo ela cairia num lugar sem sentido.
        setPosition(null);
        setPositionAt(null);
        notify(initial ? `Último mapa jogado: ${key}` : `Raid carregando: ${key}`);
      }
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
      unlistenPosition.then((u) => u()).catch(() => {});
      unlistenMap.then((u) => u()).catch(() => {});
      unlistenClickThrough.then((u) => u()).catch(() => {});
    };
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

  // Estado dos watchers, só com os ajustes abertos.
  useEffect(() => {
    if (openPanel !== "settings") return;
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
  }, [openPanel]);

  // Cada mapa tem a sua própria origem, então ao trocar de mapa a vista é recentrada.
  useEffect(() => {
    const pos = positionRef.current;
    if (pos && followPlayerRef.current) {
      setViewOffset(offsetToCenterWorld(selectedMap, pos.x, pos.z));
    } else {
      setViewOffset(offsetToCenter(getMapCenter(getMapCalibration(selectedMap))));
    }
  }, [selectedMap]);

  const togglePanel = useCallback(
    (panel: PanelId) => setOpenPanel((cur) => (cur === panel ? null : panel)),
    []
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenPanel(null);
        return;
      }
      if (isTyping(e.target) || e.ctrlKey || e.altKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === "h") togglePanel("settings");
      else if (key === "m") togglePanel("quests");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePanel]);

  const positionAgeSec =
    positionAt === null ? null : Math.max(0, (now - positionAt) / 1000);

  // Andar do jogador pela altura (y) do screenshot; null = térreo.
  const levels = getMapLevels(selectedMap);
  const activeLevel = useMemo(() => {
    if (!position || !levels) return null;
    return pickLevel(levels, position.x, position.y, position.z);
  }, [position, levels]);

  const states = useMemo(
    () => questStates(questHistory?.events ?? [], questOverrides),
    [questHistory, questOverrides]
  );

  const questLists = useMemo(() => {
    const base = { mapKey: selectedMap, states };
    return {
      active: listQuests(tasks, { ...base, filter: "active", query: "" }),
      map: listQuests(tasks, { ...base, filter: "map", query: "" }),
    };
  }, [tasks, selectedMap, states]);

  const questItems = useMemo(
    () => listQuests(tasks, { mapKey: selectedMap, states, filter: questFilter, query: taskQuery }),
    [tasks, selectedMap, states, questFilter, taskQuery]
  );

  const tasksByKey = useMemo(
    () => new Map(tasks.map((t, i) => [taskKey(t, i), t])),
    [tasks]
  );

  const selectedMarkers = useMemo(() => {
    const task = tasksByKey.get(selectedTaskKey);
    return task ? questMarkers(task, selectedTaskKey, selectedMap, levels) : [];
  }, [tasksByKey, selectedTaskKey, selectedMap, levels]);

  const mapQuestMarkers = useMemo(() => {
    const markers: QuestMarker[] = [...selectedMarkers];
    if (showActiveQuests) {
      for (const item of questLists.active) {
        if (!item.onMap || item.key === selectedTaskKey) continue;
        markers.push(...questMarkers(item.task, item.key, selectedMap, levels));
      }
    }
    return markers;
  }, [selectedMarkers, showActiveQuests, questLists, selectedTaskKey, selectedMap, levels]);

  const activeQuestsHere = questLists.active.filter((i) => i.onMap).length;

  const visibleExtracts = useMemo(
    () => filterExtracts(extracts[resolveMapKey(selectedMap)], extractFilter),
    [extracts, selectedMap, extractFilter]
  );

  const zoomBy = (factor: number) =>
    setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * factor)));

  const toggleFollow = () => {
    if (followPlayer) {
      setFollowPlayer(false);
      return;
    }
    setFollowPlayer(true);
    setViewOffset(
      position
        ? offsetToCenterWorld(selectedMap, position.x, position.z)
        : offsetToCenter(getMapCenter(getMapCalibration(selectedMap)))
    );
  };

  const focusMarker = (m: QuestMarker) => {
    setFollowPlayer(false);
    setViewOffset(offsetToCenterWorld(selectedMap, m.x, m.z));
  };

  const setQuestActive = (key: string, active: boolean) => {
    setQuestOverrides((cur) => ({ ...cur, [key]: { active, at: Date.now() } }));
  };

  const handleSnap = (pos: SnapPosition) => {
    snapWindow(pos).catch((err) => notify(`Não foi possível mover a janela: ${String(err)}`, "error"));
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
      const y = mockHeight(levels);
      await invoke<string>("create_mock_screenshot", { x: world.x, y, z: world.z });
      notify("Print simulado no mapa atual.");
    } catch (err) {
      console.error("Erro no create_mock_screenshot:", err);
      notify(`Erro ao simular print: ${String(err)}`, "error");
    }
  };

  const rootClass = [
    "overlay-root",
    radarMode ? "is-radar" : "is-full",
    autoHide && !openPanel ? "autohide" : "",
    clickThrough ? "is-click-through" : "",
  ].join(" ");

  return (
    <div className={rootClass}>
      <MapCanvas
        position={position}
        viewOffset={viewOffset}
        onViewOffsetChange={setViewOffset}
        zoom={zoom}
        onZoomChange={setZoom}
        onManualPan={() => setFollowPlayer(false)}
        mapNormalizedName={selectedMap}
        mapOpacity={mapOpacity}
        questMarkers={mapQuestMarkers}
        selectedTaskId={selectedTaskKey || null}
        extracts={visibleExtracts}
        radarMode={radarMode}
        level={activeLevel}
        positionAgeSec={positionAgeSec}
      />

      <TopBar
        mapOptions={mapOptions}
        selectedMap={selectedMap}
        onSelectMap={setSelectedMap}
        levelName={activeLevel?.name ?? null}
        positionAgeSec={positionAgeSec}
        activeQuestsHere={activeQuestsHere}
        openPanel={openPanel}
        onTogglePanel={togglePanel}
      />

      {openPanel === "quests" && (
        <QuestPanel
          onClose={() => setOpenPanel(null)}
          items={questItems}
          counts={{
            active: questLists.active.length,
            map: questLists.map.length,
            all: tasks.length,
          }}
          filter={questFilter}
          onFilter={setQuestFilter}
          query={taskQuery}
          onQuery={setTaskQuery}
          selectedKey={selectedTaskKey}
          onSelect={setSelectedTaskKey}
          showActiveOnMap={showActiveQuests}
          onShowActiveOnMap={setShowActiveQuests}
          mapKey={selectedMap}
          mapName={mapName}
          currentFloor={activeLevel?.name ?? null}
          selectedMarkers={selectedMarkers}
          onFocusMarker={focusMarker}
          onSetActive={setQuestActive}
          logsHaveProgress={(questHistory?.events.length ?? 0) > 0}
          scanning={questHistory?.scanning ?? false}
        />
      )}

      {openPanel === "settings" && (
        <SettingsPanel
          onClose={() => setOpenPanel(null)}
          extractFilter={extractFilter}
          onExtractFilter={setExtractFilter}
          radarMode={radarMode}
          onRadarMode={setRadarMode}
          followPlayer={followPlayer}
          onFollowPlayer={setFollowPlayer}
          mapOpacity={mapOpacity}
          onMapOpacity={setMapOpacity}
          autoHide={autoHide}
          onAutoHide={setAutoHide}
          onSnap={handleSnap}
          autoDetectMap={autoDetectMap}
          onAutoDetectMap={setAutoDetectMap}
          deleteScreenshots={deleteScreenshots}
          onDeleteScreenshots={setDeleteScreenshots}
          logsDir={logsDir}
          onLogsDir={setLogsDir}
          watchStatus={watchStatus}
          questHistory={questHistory}
          activeQuestTotal={questLists.active.length}
          position={position}
          levelName={activeLevel?.name ?? null}
          dataStatus={dataStatus}
          onMock={handleMock}
          onSync={() => void loadData(true)}
        />
      )}

      <MapControls
        radarMode={radarMode}
        onToggleRadar={() => setRadarMode((v) => !v)}
        onZoomIn={() => zoomBy(1.2)}
        onZoomOut={() => zoomBy(1 / 1.2)}
        followPlayer={followPlayer}
        onToggleFollow={toggleFollow}
      />

      {clickThrough && (
        <div className="click-through-pill" role="status">
          Cliques passam para o jogo · F9 para voltar
        </div>
      )}

      {toast && (
        <div key={toast.id} className={`toast toast--${toast.tone}`} role="status">
          {toast.text}
        </div>
      )}

      <div
        className="resize-grip ui-autohide"
        onPointerDown={(e) => {
          if (e.button === 0) startWindowResize();
        }}
        title="Arraste para redimensionar"
        aria-hidden="true"
      />
    </div>
  );
}

export default App;
