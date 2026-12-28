import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MapCanvas } from "./components/MapCanvas";
import { fetchTarkovData } from "./services/tarkovApi";
import { MapInfo, PlayerPosition, TaskInfo } from "./types";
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
];

function App() {
  const [position, setPosition] = useState<PlayerPosition | null>(null);
  const [maps, setMaps] = useState<MapInfo[]>([]);
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const [selectedMap, setSelectedMap] = useState<string>("customs");
  const [mapOpacity, setMapOpacity] = useState<number>(0.75);
  const [status, setStatus] = useState<string>("A inicializar...");
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);

  const mapOptions: MapInfo[] = maps.length > 0 ? maps : FALLBACK_MAPS;

  useEffect(() => {
    const unlisten = listen<PlayerPosition>("player-position", (event) => {
      setPosition(event.payload);
      setViewOffset({
        x: -event.payload.x,
        y: event.payload.z,
      });
      setStatus(`Posição atualizada (${event.payload.filename ?? "evento"})`);
    });

    loadData();

    return () => {
      unlisten.then((u) => u());
    };
  }, []);

  async function loadData() {
    try {
      setStatus("A carregar dados de json.tarkov.dev...");
      const data = await fetchTarkovData();
      setMaps(data.maps);
      setTasks(data.tasks);

      if (data.maps.length > 0) {
        const firstMap = data.maps[0].normalizedName || data.maps[0].name;
        setSelectedMap((current) => current || firstMap);
      }

      setStatus(
        `API OK: ${data.maps.length} mapas, ${data.tasks.length} missões`
      );
    } catch (err) {
      console.error("Erro ao carregar API JSON:", err);
      setStatus(
        `Erro API: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const handleMock = async () => {
    try {
      setStatus("A gerar screenshot mock...");
      await invoke("create_mock_screenshot");
      setStatus((prev) =>
        prev === "A gerar screenshot mock..." ? "Mock criado (aguardando evento...)" : prev
      );
    } catch (err) {
      console.error("Erro no create_mock_screenshot:", err);
      setStatus(`Erro no mock: ${String(err)}`);
    }
  };

  return (
    <div className="overlay-root">
      <div className="controls">
        <button onClick={handleMock}>Mock Pos</button>
        <button onClick={() => setZoom((z) => z * 1.2)}>Zoom In</button>
        <button onClick={() => setZoom((z) => z / 1.2)}>Zoom Out</button>
        <button onClick={loadData}>Recarregar API</button>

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

        <label className="opacity-control">
          Opacidade: {Math.round(mapOpacity * 100)}%
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={mapOpacity}
            onChange={(e) => setMapOpacity(Number(e.target.value))}
          />
        </label>

        <div className="pos-info">
          {position
            ? `X: ${position.x.toFixed(1)}, Z: ${position.z.toFixed(1)}, Yaw: ${position.yaw.toFixed(0)}°`
            : "Sem posição"}
        </div>

        <div className="status-info">{status}</div>
        {tasks.length > 0 && (
          <div className="maps-count">{tasks.length} missões carregadas</div>
        )}
      </div>

      <MapCanvas
        position={position}
        viewOffset={viewOffset}
        zoom={zoom}
        mapNormalizedName={selectedMap}
        mapOpacity={mapOpacity}
      />
    </div>
  );
}

export default App;