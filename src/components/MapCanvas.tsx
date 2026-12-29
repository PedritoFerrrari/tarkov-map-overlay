import { useEffect, useMemo, useRef, useState } from "react";
import {
  getImageRect,
  getMapCalibration,
  headingToScreenDeg,
  MapPoint,
  worldToMap,
} from "../data/mapCalibrations";
import { getMapLevels, MapLevel } from "../data/mapLevels";
import type { QuestMarker } from "../data/quests";
import { MapExtract, PlayerPosition } from "../types";
import { LabelPoint, visibleLabels } from "./labelLayout";
import { useLevelSvgUrl } from "./levelSvg";
import { EXTRACT_COLORS, PLAYER_COLOR, QUEST_COLOR } from "./mapColors";
import { AGE_LABEL_AFTER_SEC, formatAge, positionOpacity } from "./positionAge";

/** Objetivos noutro andar ficam assim, para não confundir com o que está ao alcance. */
const OTHER_FLOOR_OPACITY = 0.45;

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
  /** Objetivos de missões neste mapa (ativas e a selecionada). */
  questMarkers: QuestMarker[];
  /** Missão aberta no painel: os pontos dela ficam em destaque, com o texto do objetivo. */
  selectedTaskId?: string | null;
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
  questMarkers,
  selectedTaskId = null,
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

  // Andar de referência: o do jogador, ou o térreo sem posição.
  const currentFloor = level?.name ?? null;
  const quests = questMarkers
    .map((m) => {
      const selected = m.taskId === selectedTaskId;
      const otherFloor = m.level !== undefined && m.level !== currentFloor;
      const text = selected ? truncate(m.label, 34) : truncate(m.taskName, 26);
      return {
        marker: m,
        selected,
        otherFloor,
        screen: worldToScreen(m.x, m.z),
        text: otherFloor ? `${text} · ${m.level ?? "Térreo"}` : text,
      };
    })
    // Os da missão selecionada são desenhados por cima e ganham a disputa pelos rótulos.
    .sort((a, b) => Number(a.selected) - Number(b.selected));

  const extractPoints = extracts.map((e) => ({
    ...worldToScreen(e.x, e.z),
    text: truncate(e.name, 26),
  }));

  const questLabelPoints: LabelPoint[] = quests.map((q) => ({
    ...q.screen,
    text: q.text,
    size: q.selected ? 11 : 10,
    dx: 11,
  }));
  // Prioridade dos rótulos: missão selecionada, outras missões, extrações.
  const questOrder = quests.map((q, i) => ({ p: questLabelPoints[i], kind: "quest" as const, i, q }));
  const labelOrder = [
    ...questOrder.filter((o) => o.q.selected),
    ...questOrder.filter((o) => !o.q.selected),
    ...extractPoints.map((p, i) => ({ p, kind: "extract" as const, i })),
  ];
  const shownFlags = visibleLabels(labelOrder.map((o) => o.p));
  const questLabelShown = new Array<boolean>(quests.length).fill(false);
  const extractLabelShown = new Array<boolean>(extracts.length).fill(false);
  labelOrder.forEach((o, k) => {
    (o.kind === "quest" ? questLabelShown : extractLabelShown)[o.i] = shownFlags[k];
  });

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

        {!position && (
          <div className="map-hint">Tire um print no jogo para mostrar sua posição</div>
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

          {quests.map(({ marker, selected, otherFloor }) =>
            marker.outline ? (
              <polygon
                key={`${marker.id}-outline`}
                points={marker.outline
                  .map((c) => {
                    const pt = worldToScreen(c.x, c.z);
                    return `${pt.x},${pt.y}`;
                  })
                  .join(" ")}
                fill={QUEST_COLOR}
                fillOpacity={selected ? 0.22 : 0.12}
                stroke={QUEST_COLOR}
                strokeOpacity={otherFloor ? 0.5 : 0.9}
                strokeWidth={selected ? 1.6 : 1.1}
                strokeDasharray={otherFloor ? "4 3" : undefined}
                opacity={otherFloor ? OTHER_FLOOR_OPACITY : 1}
              />
            ) : null
          )}

          {quests.map(({ marker, selected, otherFloor, screen, text }, i) => (
            <g
              key={marker.id}
              className={`map-quest ${selected ? "is-selected" : ""}`}
              transform={`translate(${screen.x}, ${screen.y})`}
              opacity={otherFloor ? OTHER_FLOOR_OPACITY : 1}
            >
              {selected && <circle r={radarMode ? 11 : 13} fill={QUEST_COLOR} fillOpacity={0.22} />}
              <circle
                r={selected ? 6 : 4.5}
                fill={QUEST_COLOR}
                stroke="#0f172a"
                strokeWidth={selected ? 2 : 1.5}
                strokeDasharray={otherFloor ? "2 1.5" : undefined}
              />
              {questLabelShown[i] && (
                <text
                  x={11}
                  y={4}
                  fill={selected ? "#fef3c7" : "#fde9b8"}
                  fontSize={selected ? 11 : 10}
                  fontWeight={600}
                  style={LABEL_STROKE}
                >
                  {text}
                </text>
              )}
              <title>{`${marker.taskName}: ${marker.label}${marker.optional ? " (opcional)" : ""}`}</title>
            </g>
          ))}

          {position && (
            <g
              className="map-player"
              transform={`translate(${playerScreen.x}, ${playerScreen.y})`}
              opacity={positionOpacity(positionAgeSec)}
            >
              <polygon
                points="0,-16 10,11 0,5 -10,11"
                transform={`rotate(${headingToScreenDeg(cal, position.yaw)})`}
                fill={PLAYER_COLOR}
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