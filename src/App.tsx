import { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./App.css";

interface PlayerPosition {
  x: number;
  y: number;
  z: number;
  yaw: number;
  filename: string;
}

interface MapData {
  name: string;
  normalizedName: string;
}

interface TaskObjective {
  type: string;
  maps: MapData[];
  location: {
    x: number;
    y: number;
    z: number;
  } | null;
}

interface Task {
  name: string;
  objectives: TaskObjective[];
}

const TARKOV_DEV_API = "https://api.tarkov.dev/graphql";

function App() {
  const [position, setPosition] = useState<PlayerPosition | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [viewOffset, setViewOffset] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const unlisten = listen<PlayerPosition>("player-position", (event) => {
      setPosition(event.payload);
      // Auto-center on player
      setViewOffset({ x: -event.payload.x, y: event.payload.z });
    });

    fetchTasks();

    return () => {
      unlisten.then((u) => u());
    };
  }, []);

  async function fetchTasks() {
    const query = `
    {
      tasks {
        name
        objectives {
          type
          maps {
            name
            normalizedName
          }
          location {
            x
            y
            z
          }
        }
      }
    }
    `;

    try {
      const response = await fetch(TARKOV_DEV_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      const result = await response.json();
      setTasks(result.data.tasks);
    } catch (error) {
      console.error("Error fetching tasks:", error);
    }
  }

  useEffect(() => {
    drawMap();
  }, [position, tasks, viewOffset, zoom]);

  function drawMap() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;

    ctx.save();
    ctx.translate(centerX, centerY);
    ctx.scale(zoom, zoom);
    ctx.translate(viewOffset.x, viewOffset.y);

    // Draw Grid
    ctx.strokeStyle = "#333";
    ctx.lineWidth = 1 / zoom;
    for (let i = -2000; i <= 2000; i += 100) {
      ctx.beginPath();
      ctx.moveTo(i, -2000);
      ctx.lineTo(i, 2000);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-2000, i);
      ctx.lineTo(2000, i);
      ctx.stroke();
    }

    // Draw Objectives
    tasks.forEach(task => {
      task.objectives.forEach(obj => {
        if (obj.location) {
          ctx.fillStyle = "rgba(255, 255, 0, 0.6)";
          ctx.beginPath();
          ctx.arc(obj.location.x, obj.location.z, 5 / zoom, 0, Math.PI * 2);
          ctx.fill();
        }
      });
    });

    // Draw Player
    if (position) {
      ctx.save();
      ctx.translate(position.x, -position.z); // Map Z is usually inverted or different coord system
      ctx.rotate((position.yaw * Math.PI) / 180);
      
      ctx.fillStyle = "#00ff00";
      ctx.beginPath();
      ctx.moveTo(0, -10 / zoom);
      ctx.lineTo(7 / zoom, 10 / zoom);
      ctx.lineTo(-7 / zoom, 10 / zoom);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  const handleMock = async () => {
    await invoke("create_mock_screenshot");
  };

  return (
    <div className="overlay-root">
      <div className="controls">
        <button onClick={handleMock}>Mock Pos</button>
        <button onClick={() => setZoom(z => z * 1.2)}>Zoom In</button>
        <button onClick={() => setZoom(z => z / 1.2)}>Zoom Out</button>
        <div className="pos-info">
          {position ? `X: ${position.x.toFixed(1)}, Z: ${position.z.toFixed(1)}, Yaw: ${position.yaw.toFixed(0)}°` : "No Position"}
        </div>
      </div>
      <canvas 
        ref={canvasRef} 
        width={window.innerWidth} 
        height={window.innerHeight}
        className="map-canvas"
      />
    </div>
  );
}

export default App;
