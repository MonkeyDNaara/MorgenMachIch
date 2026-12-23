"use client";

import { useEffect, useRef, useState } from "react";
import { niceTicks } from "@/lib/charts/niceTicks";
import { scaleY, segmentPath } from "@/lib/charts/scalePoints";
import { formatShortDate } from "@/features/stats/lib/trainingStats";

const HEIGHT = 210;
const TOP = 12;
const BASELINE = 180;
const LABEL_Y = 202;
const RIGHT = 10;
/** Dots closer together than this would melt into the line; only the newest stays. */
const MIN_DOT_GAP = 11;

export type ChartValue = { key: string; date: Date; value: number; description: string };

type ExerciseChartProps = {
  /** Oldest first, at least one. */
  points: ChartValue[];
  /** Accessible name that sums up the data. */
  label: string;
  /** The axis value in words, e.g. "14 kg". */
  formatTick: (value: number) => string;
  /** Smallest step between two axis values. */
  minStep: number;
};

/**
 * The progress of one exercise (#574), hand-built in SVG at the measured width like
 * `PeriodBarChart`. Unlike `Sparkline` the points sit at their date, so a break shows as a gap
 * in time. Hover, tap or ←/→ read a point; the points are one tab stop.
 */
export default function ExerciseChart({ points, label, formatTick, minStep }: ExerciseChartProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const pointRefs = useRef<(SVGCircleElement | null)[]>([]);
  const [width, setWidth] = useState(0);
  const last = points.length - 1;
  const [focusIndex, setFocusIndex] = useState(last);
  const [tooltipIndex, setTooltipIndex] = useState<number | null>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  const values = points.map((point) => point.value);
  const ticks = niceTicks(Math.min(...values), Math.max(...values), minStep);
  const range = { min: ticks[0], max: ticks[ticks.length - 1] };
  const left = Math.max(...ticks.map((tick) => formatTick(tick).length)) * 7 + 10;
  const right = width - RIGHT;
  const start = points[0].date.getTime();
  const span = points[last].date.getTime() - start;
  const timeToX = (time: number) =>
    span === 0 ? (left + right) / 2 : left + ((time - start) / span) * (right - left);
  const valueToY = (value: number) => TOP + scaleY(value, range, BASELINE - TOP);
  const coordinates = points.map((point) => ({
    x: timeToX(point.date.getTime()),
    y: valueToY(point.value),
  }));
  const showDots = (right - left) / points.length >= MIN_DOT_GAP;
  const parts = width < 420 ? 2 : 4;
  const dates =
    span === 0
      ? [{ time: start, anchor: "middle" as const }]
      : Array.from({ length: parts + 1 }, (_, i) => ({
          time: start + (span * i) / parts,
          anchor:
            i === 0 ? ("start" as const) : i === parts ? ("end" as const) : ("middle" as const),
        }));

  function moveFocus(next: number) {
    const clamped = Math.max(0, Math.min(last, next));
    setFocusIndex(clamped);
    setTooltipIndex(clamped);
    pointRefs.current[clamped]?.focus();
  }

  /** The point nearest to the pointer, so nobody has to hit a dot. */
  function showNearest(event: React.PointerEvent<SVGSVGElement>) {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const distance = (index: number) => Math.abs(coordinates[index].x - x);
    setTooltipIndex(
      coordinates.reduce((best, _, index) => (distance(index) < distance(best) ? index : best), 0),
    );
  }

  const tooltip = tooltipIndex === null ? null : coordinates[tooltipIndex];

  return (
    <div ref={wrapperRef} className="relative w-full" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="list"
          aria-label={label}
          onPointerMove={showNearest}
          onPointerDown={showNearest}
          onPointerLeave={() => setTooltipIndex(null)}
        >
          {ticks.map((tick) => (
            <g key={tick} aria-hidden>
              <line
                x1={left}
                x2={right}
                y1={valueToY(tick)}
                y2={valueToY(tick)}
                className="stroke-line-strong"
              />
              <text
                x={0}
                y={valueToY(tick) + 4}
                className="fill-base-content/60 font-mono text-[11px]"
              >
                {formatTick(tick)}
              </text>
            </g>
          ))}
          {dates.map(({ time, anchor }) => (
            <text
              key={time}
              x={timeToX(time)}
              y={LABEL_Y}
              textAnchor={anchor}
              aria-hidden
              className="fill-base-content/60 font-mono text-[11px]"
            >
              {formatShortDate(new Date(time), new Date())}
            </text>
          ))}
          <path
            d={segmentPath(coordinates)}
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            aria-hidden
            className="stroke-accent"
          />
          {points.map((point, index) => {
            const visible = showDots || index === last || index === tooltipIndex;
            return (
              <circle
                key={point.key}
                ref={(element) => {
                  pointRefs.current[index] = element;
                }}
                cx={coordinates[index].x}
                cy={coordinates[index].y}
                r={index === last || index === tooltipIndex ? 5 : 3.5}
                strokeWidth={2}
                role="listitem"
                aria-label={point.description}
                tabIndex={index === focusIndex ? 0 : -1}
                onKeyDown={(event) => {
                  const moves: Record<string, number> = {
                    ArrowLeft: index - 1,
                    ArrowRight: index + 1,
                    Home: 0,
                    End: last,
                  };
                  if (!(event.key in moves)) return;
                  event.preventDefault();
                  moveFocus(moves[event.key]);
                }}
                onFocus={() => {
                  setFocusIndex(index);
                  setTooltipIndex(index);
                }}
                onBlur={() => setTooltipIndex(null)}
                className={`fill-accent stroke-base-200 outline-none focus-visible:stroke-base-content ${
                  visible ? "" : "opacity-0"
                }`}
              />
            );
          })}
        </svg>
      )}

      {tooltip && tooltipIndex !== null && (
        <div
          role="presentation"
          className="pointer-events-none absolute z-10 rounded-lg border border-line-strong bg-base-300 px-2 py-1 font-mono text-[11px] whitespace-nowrap shadow-overlay"
          style={{
            left: tooltip.x,
            top: tooltip.y - 10,
            transform: `translate(-${(tooltip.x / width) * 100}%, -100%)`,
          }}
        >
          {points[tooltipIndex].description}
        </div>
      )}
    </div>
  );
}
