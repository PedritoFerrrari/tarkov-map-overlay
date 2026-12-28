import { PointerEvent, WheelEvent, useEffect, useRef, useState } from "react";
import { MapMarker, PlayerPosition } from "../types";

interface MapCanvasProps {
  position: PlayerPosition | null;
  viewOffset: { x: number; y: number };
  onViewOffsetChange: (offset: { x: number; y: number }) => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onManualPan?: () => void;
  mapNormalizedName?: string;
  mapOpacity?: number;
  markers?: MapMarker[];
}

function buildMapCandidates(rawName: string): string[] {
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();
  const pascal = lower
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  const camel = pascal ? pascal.charAt(0).toLowerCase() + pascal.slice(1) : "";
  const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);

  const nameVariants = Array.from(
    new Set([trimmed, lower, capitalized, camel, pascal].filter(Boolean))
  );

  const extensions = ["svg", "png"];
  const candidates: string[] = [];

  for (const name of nameVariants) {
    for (const ext of extensions) {
      candidates.push(`/maps/${name}.${ext}`);
    }
  }

  return candidates;
}

export function MapCanvas({
  position,
  viewOffset,
  onViewOffsetChange,
  zoom,
  onZoomChange,
  onManualPan,
  mapNormalizedName,
  mapOpacity = 0.75,
  markers = [],
}: MapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewOffsetRef = useRef(viewOffset);
  viewOffsetRef.current = viewOffset;

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const dragStateRef = useRef<{
    dragging: boolean;
    lastX: number;
    lastY: number;
  }>({ dragging: false, lastX: 0, lastY: 0 });

  const [isDragging, setIsDragging] = useState(false);
  const [mapImg, setMapImg] = useState<HTMLImageElement | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [size, setSize] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  });

  useEffect(() => {
    const handleResize = () => {
      setSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (!mapNormalizedName) {
      setMapImg(null);
      setMapError(null);
      return;
    }

    let cancelled = false;
    const candidates = buildMapCandidates(mapNormalizedName);

    const tryLoad = (index: number) => {
      if (cancelled || index >= candidates.length) {
        if (!cancelled) {
          setMapImg(null);
          setMapError(`Mapa não carregado: ${candidates.slice(0, 4).join(", ")}`);
        }
        return;
      }

      const img = new Image();
      img.onload = () => {
        if (!cancelled) {
          setMapImg(img);
          setMapError(null);
        }
      };
      img.onerror = () => tryLoad(index + 1);
      img.src = candidates[index];
    };

    tryLoad(0);

    return () => {
      cancelled = true;
    };
  }, [mapNormalizedName]);

  useEffect(() => {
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

    // Grade de referência
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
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

    // Imagem do mapa
    if (mapImg) {
      ctx.save();
      ctx.globalAlpha = mapOpacity;
      const drawW = mapImg.naturalWidth || mapImg.width || 2000;
      const drawH = mapImg.naturalHeight || mapImg.height || 2000;
      ctx.drawImage(mapImg, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
    }

    // Origem (0, 0)
    ctx.fillStyle = "rgba(255, 80, 80, 0.85)";
    ctx.beginPath();
    ctx.arc(0, 0, 6 / zoom, 0, Math.PI * 2);
    ctx.fill();

    // Marcadores da missão ativa
    for (const marker of markers) {
      const mx = marker.x;
      const mz = -marker.z;

      ctx.save();
      ctx.fillStyle = "#ffb703";
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = 2 / zoom;
      ctx.beginPath();
      ctx.arc(mx, mz, 8 / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = `${Math.max(11, 13 / zoom)}px sans-serif`;
      ctx.fillStyle = "#fef3c7";
      ctx.fillText(marker.label, mx + 12 / zoom, mz + 4 / zoom);
      ctx.restore();
    }

    // Marcador do jogador
    if (position) {
      ctx.save();
      ctx.translate(position.x, -position.z);
      ctx.rotate((position.yaw * Math.PI) / 180);

      ctx.fillStyle = "#00ff66";
      ctx.beginPath();
      ctx.moveTo(0, -12 / zoom);
      ctx.lineTo(8 / zoom, 10 / zoom);
      ctx.lineTo(-8 / zoom, 10 / zoom);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();

    if (mapError) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.78)";
      ctx.fillRect(
        12,
        canvas.height - 44,
        Math.min(canvas.width - 24, 620),
        32
      );
      ctx.fillStyle = "#ff8080";
      ctx.font = "13px monospace";
      ctx.fillText(mapError, 20, canvas.height - 23);
    }
  }, [position, viewOffset, zoom, mapImg, mapError, mapOpacity, size, markers]);

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      dragging: true,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    setIsDragging(true);
    onManualPan?.();
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current.dragging) return;
    const currentZoom = zoomRef.current || 1;
    const dx = (e.clientX - dragStateRef.current.lastX) / currentZoom;
    const dy = (e.clientY - dragStateRef.current.lastY) / currentZoom;

    dragStateRef.current.lastX = e.clientX;
    dragStateRef.current.lastY = e.clientY;

    const prev = viewOffsetRef.current;
    onViewOffsetChange({
      x: prev.x + dx,
      y: prev.y + dy,
    });
  };

  const handlePointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current.dragging) return;
    dragStateRef.current.dragging = false;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: WheelEvent<HTMLCanvasElement>) => {
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.min(6, Math.max(0.2, zoomRef.current * factor));
    onZoomChange(nextZoom);
  };

  return (
    <canvas
      ref={canvasRef}
      width={size.width}
      height={size.height}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      className="map-canvas"
      style={{
        position: "relative",
        zIndex: 1,
        cursor: isDragging ? "grabbing" : "grab",
        touchAction: "none",
      }}
    />
  );
}