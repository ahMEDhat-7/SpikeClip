"use client";

import { useRef, useState, useCallback } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceArea,
  ReferenceLine,
} from "recharts";
import { HeatmapSpike, ScoredBlock } from "@/domain/entities/job";
import { formatTime } from "@/lib/format";

interface HeatmapChartProps {
  heatmap: HeatmapSpike[];
  scenes?: ScoredBlock[];
  onSceneClick?: (scene: ScoredBlock) => void;
  addStartMarker?: number | null;
  hoverTime?: number | null;
  onChartClick?: (time: number) => void;
  onChartMouseMove?: (time: number | null) => void;
  onDragCreate?: (startTime: number, endTime: number) => void;
  interactive?: boolean;
  dragPreview?: { start: number; end: number } | null;
}

export function HeatmapChart({
  heatmap,
  scenes = [],
  onSceneClick,
  addStartMarker = null,
  hoverTime = null,
  onChartClick,
  onChartMouseMove,
  onDragCreate,
  interactive = false,
  dragPreview = null,
}: HeatmapChartProps) {
  const chartRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<number | null>(null);
  const [dragCurrent, setDragCurrent] = useState<number | null>(null);

  const data = heatmap.map((point) => ({
    time: point.start_time,
    intensity: point.value,
    label: formatTime(point.start_time),
  }));

  const getTimeFromMouseEvent = useCallback(
    (e: React.MouseEvent): number | null => {
      if (!chartRef.current) return null;
      const rect = chartRef.current.querySelector(".recharts-wrapper");
      if (!rect) return null;

      const chartArea = chartRef.current.querySelector(".recharts-surface");
      if (!chartArea) return null;

      const bounds = chartArea.getBoundingClientRect();
      const x = e.clientX - bounds.left;
      const fraction = Math.max(0, Math.min(1, x / bounds.width));

      const maxTime = heatmap.length > 0 ? heatmap[heatmap.length - 1].start_time : 100;
      return fraction * maxTime;
    },
    [heatmap]
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (!interactive || !onDragCreate) return;
      const time = getTimeFromMouseEvent(e);
      if (time === null) return;

      setIsDragging(true);
      setDragStart(time);
      setDragCurrent(time);
    },
    [interactive, onDragCreate, getTimeFromMouseEvent]
  );

  const handleMouseMove = useCallback(
    (state: { activePayload?: Array<{ payload: { time: number } }> }) => {
      const payload = state?.activePayload?.[0]?.payload;

      if (isDragging && payload) {
        setDragCurrent(payload.time);
        return;
      }

      if (interactive && onChartMouseMove && payload) {
        onChartMouseMove(payload.time);
      }
    },
    [isDragging, interactive, onChartMouseMove]
  );

  const handleMouseUp = useCallback(
    (state: { activePayload?: Array<{ payload: { time: number } }> }) => {
      if (!isDragging || dragStart === null) return;

      const payload = state?.activePayload?.[0]?.payload;
      const endTime = payload?.time ?? dragCurrent ?? dragStart;

      const start = Math.min(dragStart, endTime);
      const end = Math.max(dragStart, endTime);

      if (end - start >= 1 && onDragCreate) {
        onDragCreate(start, end);
      }

      setIsDragging(false);
      setDragStart(null);
      setDragCurrent(null);
    },
    [isDragging, dragStart, dragCurrent, onDragCreate]
  );

  const handleMouseLeave = useCallback(() => {
    if (isDragging) {
      setIsDragging(false);
      setDragStart(null);
      setDragCurrent(null);
    }
    if (interactive && onChartMouseMove) {
      onChartMouseMove(null);
    }
  }, [isDragging, interactive, onChartMouseMove]);

  const handleClick = useCallback(
    (state: { activePayload?: Array<{ payload: { time: number } }> }) => {
      if (isDragging || !interactive || !onChartClick) return;
      const payload = state?.activePayload?.[0]?.payload;
      if (payload) {
        onChartClick(payload.time);
      }
    },
    [isDragging, interactive, onChartClick]
  );

  const activeDragStart = dragPreview?.start ?? (isDragging && dragStart !== null ? dragStart : null);
  const activeDragEnd = dragPreview?.end ?? (isDragging && dragCurrent !== null ? dragCurrent : null);

  return (
    <div
      ref={chartRef}
      className={`w-full h-full ${interactive ? "cursor-crosshair" : ""} transition-opacity duration-500`}
      onMouseDown={handleMouseDown}
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
          onClick={handleClick}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
        >
          <defs>
            <linearGradient id="intensityGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.38} />
              <stop offset="65%" stopColor="var(--color-primary)" stopOpacity={0.08} />
              <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0.01} />
            </linearGradient>
            <linearGradient id="sceneGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-warning)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--color-warning)" stopOpacity={0.04} />
            </linearGradient>
            <linearGradient id="dragGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-success)" stopOpacity={0.32} />
              <stop offset="100%" stopColor="var(--color-success)" stopOpacity={0.04} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-hairline)" vertical={false} />
          <XAxis
            dataKey="label"
            stroke="var(--color-muted-foreground)"
            tickLine={false}
            axisLine={{ stroke: "var(--color-hairline)" }}
            fontSize={11}
            fontFamily="var(--font-mono)"
            interval={Math.max(1, Math.floor(data.length / 10))}
            minTickGap={28}
          />
          <YAxis
            domain={[0, 1]}
            tickLine={false}
            axisLine={false}
            stroke="var(--color-muted-foreground)"
            fontSize={11}
            fontFamily="var(--font-mono)"
            width={32}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "var(--color-card)",
              border: "1px solid var(--color-hairline-strong)",
              borderRadius: "8px",
              fontFamily: "var(--font-mono)",
              fontSize: "12px",
              fontVariantNumeric: "tabular-nums",
              boxShadow: "0 4px 16px rgba(0,0,0,0.14)",
              padding: "6px 10px",
              color: "var(--color-foreground)",
            }}
            itemStyle={{ color: "var(--color-foreground)" }}
            labelStyle={{ color: "var(--color-muted-foreground)", marginBottom: "2px" }}
            formatter={(value: number) => [
              `${(value * 100).toFixed(0)}%`,
              "Intensity",
            ]}
            labelFormatter={(label) => `Time ${label}`}
          />
          <Area
            type="monotone"
            dataKey="intensity"
            stroke="var(--color-primary)"
            fill="url(#intensityGradient)"
            strokeWidth={1.75}
            activeDot={{
              r: 4,
              fill: "var(--color-primary)",
              stroke: "var(--color-background)",
              strokeWidth: 2,
            }}
          />
          {scenes.map((scene, i) => (
            <ReferenceArea
              key={i}
              x1={formatTime(scene.start_time)}
              x2={formatTime(scene.end_time)}
              fill="url(#sceneGradient)"
              stroke="var(--color-warning)"
              strokeOpacity={0.65}
              strokeWidth={1}
              strokeDasharray="4 2"
              onClick={() => onSceneClick?.(scene)}
              style={{
                cursor: onSceneClick ? "pointer" : "default",
                transition: "stroke-opacity 150ms ease",
              }}
              onMouseEnter={(e: React.MouseEvent<SVGRectElement>) => {
                e.currentTarget.style.strokeOpacity = "1";
              }}
              onMouseLeave={(e: React.MouseEvent<SVGRectElement>) => {
                e.currentTarget.style.strokeOpacity = "0.65";
              }}
            />
          ))}
          {activeDragStart !== null && activeDragEnd !== null && (
            <ReferenceArea
              x1={formatTime(Math.min(activeDragStart, activeDragEnd))}
              x2={formatTime(Math.max(activeDragStart, activeDragEnd))}
              fill="url(#dragGradient)"
              stroke="var(--color-success)"
              strokeOpacity={0.85}
              strokeWidth={1.5}
              strokeDasharray="6 3"
            />
          )}
          {addStartMarker !== null && (
            <ReferenceLine
              x={formatTime(addStartMarker)}
              stroke="var(--color-success)"
              strokeDasharray="6 3"
              strokeWidth={1.5}
              label={{
                value: "Start",
                position: "top",
                fill: "var(--color-success)",
                fontSize: 11,
                fontFamily: "var(--font-mono)",
              }}
            />
          )}
          {hoverTime !== null && addStartMarker === null && !isDragging && (
            <ReferenceLine
              x={formatTime(hoverTime)}
              stroke="var(--color-muted-foreground)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
