import { useEffect, useMemo, useRef, useState } from "react";
import {
  getImageRect,
  getMapCalibration,
  headingToScreenDeg,
  MapPoint,
  worldToMap,
} from "../data/mapCalibrations";
import { getMapLevels, MapLevel } from "../data/mapLevels";
import { ExtractFaction, MapExtract, MapMarker, PlayerPosition } from "../types";
import { visibleLabels } from "./labelLayout";
import { useLevelSvgUrl } from "./levelSvg";
import { AGE_LABEL_AFTER_SEC, formatAge, positionOpacity } from "./positionAge";

const EXTRACT_COLORS: Record<ExtractFaction, string> = {
  pmc: "#4ade80",
  scav: "#fb923c",
  shared: "#2dd4bf",
  transit: "#c084fc",
};

const LABEL_STROKE = {
  paintOrder: "stroke",
  stroke: "rgba(2, 6, 23, 0.92)",
  strokeWidth: 3,
} as const;

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

interface MapCanvasProps {
  position: PlayerPosition | null;
  /** Deslocamento da vista no plano do mapa (metros); -worldToMap(p) centra o ponto p. */
  viewOffset: { x: number; y: number };
  onViewOffsetChange: (next: { x: number; y: number }) => void;
  zoom: number;
  onZoomChange: (next: number) => void;
  onManualPan: () => void;
  mapNormalizedName: string;
  mapOpacity: number;
  markers: MapMarker[];
  /** Extrações e transits do mapa, já filtrados por facção. */
  extracts?: MapExtract[];
  radarMode?: boolean;
  /** Andar em que o jogador está (null = térreo); só esse andar é desenhado. */
  level?: MapLevel | null;
  /** Segundos desde o último screenshot; a seta vai esmaecendo conforme envelhece. */
  positionAgeSec?: number | null;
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
  extracts = [],
  radarMode = false,
  level = null,
  positionAgeSec = null,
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
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 720 });

  const cal = useMemo(
    () => getMapCalibration(mapNormalizedName),
    [mapNormalizedName]
  );
  const imageRect = useMemo(() => getImageRect(cal), [cal]);
  const imageSrc = cal.svg ? `/maps/${cal.svg}` : null;
  const levels = getMapLevels(mapNormalizedName);
  const mapSvg = useLevelSvgUrl(
    imageSrc,
    levels?.baseLayer ?? null,
    level?.svgLayer ?? null
  );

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

  const radarDiameter = Math.max(
    240,
    Math.min(viewportSize.width - 24, viewportSize.height - 24, 620)
  );

  const centerX = radarMode ? radarDiameter / 2 : viewportSize.width / 2;
  const centerY = radarMode ? radarDiameter / 2 : viewportSize.height / 2;
  const pxPerWorld = cal.pxPerMeter * zoom;

  const mapToScreen = (p: MapPoint) => ({
    x: centerX + (p.x + viewOffset.x) * pxPerWorld,
    y: centerY + (p.y + viewOffset.y) * pxPerWorld,
  });

  const worldToScreen = (worldX: number, worldZ: number) =>
    mapToScreen(worldToMap(cal, worldX, worldZ));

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
    const dx = (e.clientX - dragRef.current.startX) / pxPerWorld;
    const dy = (e.clientY - dragRef.current.startY) / pxPerWorld;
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

  const imageTopLeft = mapToScreen(imageRect);

  const extractPoints = extracts.map((e) => ({
    ...worldToScreen(e.x, e.z),
    text: truncate(e.name, 26),
  }));
  const extractLabelShown = visibleLabels(extractPoints);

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

        {mapSvg.url ? (
          <img
            src={mapSvg.url}
            alt={mapNormalizedName}
            draggable={false}
            className="map-image"
            style={{
              opacity: mapOpacity,
              width: imageRect.width * pxPerWorld,
              height: imageRect.height * pxPerWorld,
              transform: `translate(${imageTopLeft.x}px, ${imageTopLeft.y}px)`,
            }}
          />
        ) : (
          (!imageSrc || mapSvg.failed) && (
            <div className="map-missing-banner">
              Mapa não carregado: {imageSrc ?? mapNormalizedName}
            </div>
          )
        )}

        {level && (
          <div className="map-level-badge">
            {level.name}
            {!level.svgLayer && " (sem planta)"}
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

          {extracts.map((extract, i) => {
            const pt = extractPoints[i];
            const color = EXTRACT_COLORS[extract.faction];
            return (
              <g
                key={extract.id}
                className="map-extract"
                transform={`translate(${pt.x}, ${pt.y})`}
              >
                <rect
                  x={-5}
                  y={-5}
                  width={10}
                  height={10}
                  transform="rotate(45)"
                  fill={color}
                  stroke="#0f172a"
                  strokeWidth={1.5}
                />
                {extractLabelShown[i] && (
                  <text
                    x={9}
                    y={4}
                    fill={color}
                    fontSize={10}
                    fontWeight={600}
                    style={LABEL_STROKE}
                  >
                    {pt.text}
                  </text>
                )}
                <title>{extract.name}</title>
              </g>
            );
          })}

          {markers.map((marker) => {
            const pt = worldToScreen(marker.x, marker.z);
            return (
              <g key={marker.id} transform={`translate(${pt.x}, ${pt.y})`}>
                <circle r={radarMode ? 11 : 13} fill="rgba(255, 183, 3, 0.22)" />
                <circle r={6} fill="#ffb703" stroke="#0f172a" strokeWidth={2} />
                <text
                  x={11}
                  y={4}
                  fill="#fef3c7"
                  fontSize={11}
                  fontWeight={600}
                  style={LABEL_STROKE}
                >
                  {truncate(marker.label, 34)}
                </text>
              </g>
            );
          })}

          {position && (
            <g
              className="map-player"
              transform={`translate(${playerScreen.x}, ${playerScreen.y})`}
              opacity={positionOpacity(positionAgeSec)}
            >
              <polygon
                points="0,-16 10,11 0,5 -10,11"
                transform={`rotate(${headingToScreenDeg(cal, position.yaw)})`}
                fill="#38bdf8"
                stroke="#082f49"
                strokeWidth={2}
              />
              {positionAgeSec !== null && positionAgeSec >= AGE_LABEL_AFTER_SEC && (
                <text
                  className="map-player-age"
                  y={30}
                  textAnchor="middle"
                  fill="#bae6fd"
                  fontSize={10}
                  fontWeight={600}
                  style={LABEL_STROKE}
                >
                  há {formatAge(positionAgeSec)}
                </text>
              )}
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