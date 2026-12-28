import { useEffect, useMemo, useRef, useState } from "react";
import { MapMarker, PlayerPosition } from "../types";

interface MapCanvasProps {
  position: PlayerPosition | null;
  viewOffset: { x: number; y: number };
  onViewOffsetChange: (next: { x: number; y: number }) => void;
  zoom: number;
  onZoomChange: (next: number) => void;
  onManualPan: () => void;
  mapNormalizedName: string;
  mapOpacity: number;
  markers: MapMarker[];
  radarMode?: boolean;
}

const WORLD_TO_PX = 0.35;

function getMapCandidates(normalizedName: string): string[] {
  const clean = (normalizedName || "customs").trim().toLowerCase();
  const title = clean
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join("");

  return [
    `/maps/${clean}.svg`,
    `/maps/${clean}.png`,
    `/maps/${title}.svg`,
    `/maps/${title}.png`,
  ];
}

export function MapCanvas({
  position,
  viewOffset,
  onViewOffsetChange,
  zoom,
  onZoomChange,
  onManualPan,
  mapNormalizedName,
  mapOpacity,
  markers,
  radarMode = false,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });

  const [isDragging, setIsDragging] = useState(false);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [failedCandidates, setFailedCandidates] = useState<string[]>([]);
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 720 });

  const candidates = useMemo(
    () => getMapCandidates(mapNormalizedName),
    [mapNormalizedName]
  );

  useEffect(() => {
    setFailedCandidates([]);
    setImageSrc(candidates[0] ?? null);
  }, [candidates]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      setViewportSize({
        width: el.clientWidth || 1280,
        height: el.clientHeight || 720,
      });
    };

    updateSize();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateSize);
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  const handleImageError = () => {
    const nextFailed = imageSrc
      ? Array.from(new Set([...failedCandidates, imageSrc]))
      : failedCandidates;
    setFailedCandidates(nextFailed);

    const nextCandidate = candidates.find((c) => !nextFailed.includes(c));
    setImageSrc(nextCandidate ?? null);
  };

  const radarDiameter = Math.max(
    240,
    Math.min(viewportSize.width - 48, viewportSize.height - 120, 620)
  );

  const centerX = radarMode ? radarDiameter / 2 : viewportSize.width / 2;
  const centerY = radarMode ? radarDiameter / 2 : viewportSize.height / 2;

  const worldToScreen = (worldX: number, worldZ: number) => ({
    x: centerX + (worldX + viewOffset.x) * WORLD_TO_PX * zoom,
    y: centerY + (-worldZ + viewOffset.y) * WORLD_TO_PX * zoom,
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: viewOffset.x,
      originY: viewOffset.y,
    };
    setIsDragging(true);
    onManualPan();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = (e.clientX - dragRef.current.startX) / (WORLD_TO_PX * zoom);
    const dy = (e.clientY - dragRef.current.startY) / (WORLD_TO_PX * zoom);
    onViewOffsetChange({
      x: dragRef.current.originX + dx,
      y: dragRef.current.originY + dy,
    });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    const nextZoom = Math.min(6, Math.max(0.25, zoom * factor));
    onZoomChange(nextZoom);
  };

  const playerScreen = position
    ? worldToScreen(position.x, position.z)
    : { x: centerX, y: centerY };

  const mapTransform = `translate(${centerX + viewOffset.x * WORLD_TO_PX * zoom}px, ${
    centerY + viewOffset.y * WORLD_TO_PX * zoom
  }px) scale(${zoom})`;

  return (
    <div
      ref={containerRef}
      className={`map-stage ${radarMode ? "map-stage--radar" : "map-stage--full"}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onWheel={handleWheel}
      style={{
        cursor: isDragging ? "grabbing" : "grab",
      }}
    >
      <div
        className={`map-viewport ${radarMode ? "map-viewport--radar" : ""}`}
        style={
          radarMode
            ? {
                width: radarDiameter,
                height: radarDiameter,
              }
            : undefined
        }
      >
        <div
          className="map-grid-bg"
          style={{
            opacity: Math.max(0.25, mapOpacity * 0.55),
          }}
        />

        {imageSrc ? (
          <img
            src={imageSrc}
            alt={mapNormalizedName}
            draggable={false}
            onError={handleImageError}
            className="map-image"
            style={{
              opacity: mapOpacity,
              transform: mapTransform,
              transformOrigin: "center center",
            }}
          />
        ) : (
          <div className="map-missing-banner">
            Mapa não carregado: {candidates.join(", ")}
          </div>
        )}

        <svg
          className="map-overlay-svg"
          width={radarMode ? radarDiameter : viewportSize.width}
          height={radarMode ? radarDiameter : viewportSize.height}
        >
          {radarMode && (
            <g className="radar-rings">
              <circle
                cx={centerX}
                cy={centerY}
                r={radarDiameter * 0.48}
                fill="none"
                stroke="rgba(148, 163, 184, 0.25)"
                strokeWidth={1.5}
              />
              <circle
                cx={centerX}
                cy={centerY}
                r={radarDiameter * 0.32}
                fill="none"
                stroke="rgba(148, 163, 184, 0.14)"
                strokeDasharray="4 6"
              />
              <circle
                cx={centerX}
                cy={centerY}
                r={radarDiameter * 0.16}
                fill="none"
                stroke="rgba(148, 163, 184, 0.12)"
                strokeDasharray="2 6"
              />
              <line
                x1={centerX}
                y1={12}
                x2={centerX}
                y2={radarDiameter - 12}
                stroke="rgba(148, 163, 184, 0.14)"
              />
              <line
                x1={12}
                y1={centerY}
                x2={radarDiameter - 12}
                y2={centerY}
                stroke="rgba(148, 163, 184, 0.14)"
              />
            </g>
          )}

          {markers.map((marker) => {
            const pt = worldToScreen(marker.x, marker.z);
            return (
              <g
                key={marker.id}
                transform={`translate(${pt.x}, ${pt.y})`}
              >
                <circle
                  r={radarMode ? 11 : 13}
                  fill="rgba(255, 183, 3, 0.22)"
                />
                <circle
                  r={6}
                  fill="#ffb703"
                  stroke="#0f172a"
                  strokeWidth={2}
                />
                <text
                  x={11}
                  y={4}
                  fill="#fef3c7"
                  fontSize={11}
                  fontWeight={600}
                  style={{
                    paintOrder: "stroke",
                    stroke: "rgba(2, 6, 23, 0.92)",
                    strokeWidth: 3,
                  }}
                >
                  {marker.label.length > 34
                    ? `${marker.label.slice(0, 34)}…`
                    : marker.label}
                </text>
              </g>
            );
          })}

          {position && (
            <g
              transform={`translate(${playerScreen.x}, ${playerScreen.y}) rotate(${-position.yaw})`}
            >
              <polygon
                points="0,-16 10,11 0,5 -10,11"
                fill="#38bdf8"
                stroke="#082f49"
                strokeWidth={2}
              />
            </g>
          )}

          {!position && (
            <circle
              cx={centerX}
              cy={centerY}
              r={5}
              fill="#fb7185"
              stroke="#0f172a"
              strokeWidth={1.5}
            />
          )}
        </svg>

        {radarMode && (
          <>
            <div className="radar-cardinal radar-n">N</div>
            <div className="radar-cardinal radar-e">L</div>
            <div className="radar-cardinal radar-s">S</div>
            <div className="radar-cardinal radar-w">O</div>
          </>
        )}
      </div>
    </div>
  );
}