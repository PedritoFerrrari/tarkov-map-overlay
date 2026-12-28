import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  currentMonitor,
  getCurrentWindow,
  PhysicalPosition,
} from "@tauri-apps/api/window";
import { MapCanvas } from "./components/MapCanvas";
import { fetchTarkovData } from "./services/tarkovApi";
import { MapInfo, MapMarker, PlayerPosition, TaskInfo } from "./types";
import "./App.css";

type WindowPreset =
  | "top-left"
  | "top-right"
  | "center"
  | "bottom-left"
  | "bottom-right";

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

const BSG_MAP_ID_TO_NORM: Record<string, string> = {
  "55f2d3fd4bdc2dd4048b4561": "customs",
  "56f40101d2720b2a4d8b45d6": "woods",
  "5714dbc024597771384a510d": "interchange",
  "5704cf61d2720bac5b8b4567": "reserve",
  "5704cfbe2d77716b6268b4567": "shoreline",
  "5704e554d2720bac5b8b456e": "lighthouse",
  "5714dc342459777137212e12": "streets-of-tarkov",
  "65b8d6f5c4175c71770c76e8": "ground-zero",
  "559472764bdc2d8a408b457d": "factory",
  "566abbc64bdc2d92178b4576": "labs",
};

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
  const [maps, setMaps] = useState<MapInfo[]>([]);
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const [selectedMap, setSelectedMap] = useState<string>("customs");
  const [mapOpacity, setMapOpacity] = useState<number>(0.75);
  const [status, setStatus] = useState<string>("A inicializar...");
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [followPlayer, setFollowPlayer] = useState(false);
  const [windowPreset, setWindowPreset] = useState<WindowPreset>("top-left");

  const [questDrawerOpen, setQuestDrawerOpen] = useState<boolean>(true);
  const [taskQuery, setTaskQuery] = useState<string>("");
  const [selectedTaskKey, setSelectedTaskKey] = useState<string>("");

  const followPlayerRef = useRef(followPlayer);
  followPlayerRef.current = followPlayer;

  const mapOptions: MapInfo[] = maps.length > 0 ? maps : FALLBACK_MAPS;

  useEffect(() => {
    const unlisten = listen<PlayerPosition>("player-position", (event) => {
      setPosition(event.payload);
      if (followPlayerRef.current) {
        setViewOffset({
          x: -event.payload.x,
          y: event.payload.z,
        });
      }
      setStatus(`Posição atualizada (${event.payload.filename ?? "evento"})`);
    });

    void loadData();

    return () => {
      unlisten.then((u) => u());
    };
  }, []);

  async function loadData() {
    try {
      setStatus("A carregar dados da API Tarkov...");
      const data = await fetchTarkovData();
      const validMaps = data.maps.length > 0 ? data.maps : FALLBACK_MAPS;
      setMaps(validMaps);
      setTasks(data.tasks);

      setSelectedMap((current) => {
        const currentKey = normalizeMapKey(current);
        const exists = validMaps.some(
          (m) => normalizeMapKey(m.normalizedName ?? m.name) === currentKey
        );
        if (exists) return current;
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

  const activeMarkers = useMemo(
    () => extractTaskMarkers(activeTask, selectedMap),
    [activeTask, selectedMap]
  );

  const applyWindowPreset = async (preset: WindowPreset) => {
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
      setStatus(`Janela movida para ${preset}`);
    } catch (err) {
      console.error("Erro ao mover janela:", err);
      setStatus(`Erro ao mover janela: ${String(err)}`);
    }
  };

  const handleResetView = () => {
    if (position) {
      setViewOffset({ x: -position.x, y: position.z });
    } else {
      setViewOffset({ x: 0, y: 0 });
    }
    setZoom(1);
  };

  const handleFocusFirstMarker = () => {
    if (activeMarkers.length === 0) return;
    const first = activeMarkers[0];
    setFollowPlayer(false);
    setViewOffset({ x: -first.x, y: first.z });
  };

  const handleMock = async () => {
    try {
      setStatus("A gerar screenshot mock...");
      await invoke("create_mock_screenshot");
      setStatus((prev) =>
        prev === "A gerar screenshot mock..."
          ? "Mock criado (a aguardar evento...)"
          : prev
      );
    } catch (err) {
      console.error("Erro no create_mock_screenshot:", err);
      setStatus(`Erro no mock: ${String(err)}`);
    }
  };

  return (
    <div
      className="overlay-root"
      style={{
        position: "relative",
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        background: "rgba(10, 14, 20, 0.72)",
        color: "#e5e7eb",
      }}
    >
      <div
        className="controls"
        style={{
          position: "absolute",
          top: 10,
          left: 10,
          right: 10,
          zIndex: 10,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 8,
          padding: "8px 10px",
          borderRadius: 8,
          background: "rgba(15, 23, 42, 0.88)",
          border: "1px solid rgba(148, 163, 184, 0.25)",
          backdropFilter: "blur(6px)",
        }}
      >
        <button onClick={handleMock}>Mock Pos</button>
        <button onClick={() => setZoom((z) => Math.min(6, z * 1.2))}>+</button>
        <button onClick={() => setZoom((z) => Math.max(0.2, z / 1.2))}>-</button>
        <button onClick={handleResetView}>Resetar</button>
        <button onClick={() => setFollowPlayer((v) => !v)}>
          {followPlayer ? "Seguir: ON" : "Seguir: OFF"}
        </button>
        <button onClick={() => setQuestDrawerOpen((o) => !o)}>
          {questDrawerOpen ? "Ocultar Missões" : "Missões"}
        </button>
        <button onClick={() => void loadData()}>Recarregar API</button>

        <select
          value={windowPreset}
          onChange={(e) => applyWindowPreset(e.target.value as WindowPreset)}
          title="Posição da janela"
        >
          <option value="top-left">Janela: Topo Esq.</option>
          <option value="top-right">Janela: Topo Dir.</option>
          <option value="center">Janela: Centro</option>
          <option value="bottom-left">Janela: Baixo Esq.</option>
          <option value="bottom-right">Janela: Baixo Dir.</option>
        </select>

        <select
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

        <label
          className="opacity-control"
          style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}
        >
          Opacidade {Math.round(mapOpacity * 100)}%
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={mapOpacity}
            onChange={(e) => setMapOpacity(Number(e.target.value))}
          />
        </label>

        <div className="pos-info" style={{ fontSize: 12, marginLeft: "auto" }}>
          {position
            ? `X: ${position.x.toFixed(1)}, Z: ${position.z.toFixed(1)}, Yaw: ${position.yaw.toFixed(0)}°`
            : "Sem posição"}
        </div>

        <div className="status-info" style={{ fontSize: 12, opacity: 0.85 }}>
          {status || "Sem estado"}
        </div>
      </div>

      {questDrawerOpen && (
        <aside
          style={{
            position: "absolute",
            top: 84,
            right: 10,
            bottom: 10,
            width: 310,
            minHeight: 0,
            zIndex: 9,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: 10,
            borderRadius: 8,
            background: "rgba(15, 23, 42, 0.92)",
            border: "1px solid rgba(148, 163, 184, 0.25)",
            backdropFilter: "blur(6px)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexShrink: 0,
            }}
          >
            <strong style={{ fontSize: 13 }}>
              Missões ({filteredTasks.length})
            </strong>
            {activeTask && (
              <button
                onClick={() => setSelectedTaskKey("")}
                style={{ fontSize: 11, padding: "2px 6px" }}
              >
                Limpar
              </button>
            )}
          </div>

          <input
            type="text"
            placeholder="Buscar missão ou trader..."
            value={taskQuery}
            onChange={(e) => setTaskQuery(e.target.value)}
            style={{
              flexShrink: 0,
              padding: "6px 8px",
              borderRadius: 6,
              border: "1px solid rgba(148, 163, 184, 0.3)",
              background: "rgba(2, 6, 23, 0.7)",
              color: "#f8fafc",
              fontSize: 12,
            }}
          />

          {activeTask && (
            <div
              style={{
                flexShrink: 0,
                padding: 8,
                borderRadius: 6,
                background: "rgba(255, 183, 3, 0.12)",
                border: "1px solid rgba(255, 183, 3, 0.35)",
                fontSize: 12,
              }}
            >
              <div style={{ fontWeight: 600, color: "#fde68a" }}>
                {activeTask.name}
              </div>
              <div style={{ marginTop: 4, opacity: 0.9 }}>
                {activeMarkers.length > 0
                  ? `${activeMarkers.length} ponto(s) no mapa`
                  : "Sem coordenadas neste payload da API"}
              </div>
              {activeMarkers.length > 0 && (
                <button
                  onClick={handleFocusFirstMarker}
                  style={{ marginTop: 6, fontSize: 11, padding: "3px 8px" }}
                >
                  Centralizar no objetivo
                </button>
              )}
            </div>
          )}

          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            {filteredTasks.slice(0, 150).map((task, idx) => {
              const key = task.id ?? `${task.name}-${idx}`;
              const isSelected = key === selectedTaskKey;
              return (
                <button
                  key={key}
                  onClick={() => setSelectedTaskKey(isSelected ? "" : key)}
                  style={{
                    flexShrink: 0,
                    textAlign: "left",
                    padding: "7px 8px",
                    borderRadius: 6,
                    border: isSelected
                      ? "1px solid #ffb703"
                      : "1px solid rgba(148, 163, 184, 0.15)",
                    background: isSelected
                      ? "rgba(255, 183, 3, 0.18)"
                      : "rgba(30, 41, 59, 0.65)",
                    color: "#f1f5f9",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  <div>{task.name}</div>
                  {task.trader?.name && (
                    <div style={{ fontSize: 11, opacity: 0.7 }}>
                      {task.trader.name}
                    </div>
                  )}
                </button>
              );
            })}
            {filteredTasks.length === 0 && (
              <div style={{ fontSize: 12, opacity: 0.7, padding: 8 }}>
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
      />
    </div>
  );
}

export default App;