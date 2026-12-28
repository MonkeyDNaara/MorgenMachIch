"use client";

import { useEffect, useRef, useState } from "react";
import { alignTicks, niceTicks } from "@/lib/charts/niceTicks";
import {
  lineSegments,
  scaleY,
  segmentPath,
  type ChartPoint as LinePoint,
} from "@/lib/charts/scalePoints";
import { axisDays, formatShortDate } from "@/features/stats/lib/trainingStats";

const HEIGHT = 210;
const TOP = 12;
const BASELINE = 180;
const LABEL_Y = 202;
const RIGHT = 10;
/** Width of an axis label: its characters plus the gap to the chart. */
const labelWidth = (labels: string[]) => Math.max(...labels.map((text) => text.length)) * 7 + 10;
/** Dots closer together than this would melt into the line; only the newest stays. */
const MIN_DOT_GAP = 11;

export type ChartPoint = { key: string; date: Date; description: string };

export type ChartLine = {
  /** One value per point, at least one of them entered; `null` is a gap in the line (#600). */
  values: (number | null)[];
  /** The axis value in words, e.g. "14 kg". */
  formatTick: (value: number) => string;
  /** Smallest step between two axis values. */
  minStep: number;
  /** Dashed and without the accent color, so two lines differ without color too. */
  dashed?: boolean;
};

type ExerciseChartProps = {
  /** Oldest first, at least one. */
  points: ChartPoint[];
  /** One line, or two: the second one has its own axis on the right (#434). */
  lines: [ChartLine, ChartLine?];
  /** Accessible name that sums up the data. */
  label: string;
};

const DASHES = "5 4";
const strokeOf = (line: ChartLine) => (line.dashed ? "stroke-base-content/70" : "stroke-accent");
const fillOf = (line: ChartLine) => (line.dashed ? "fill-base-content" : "fill-accent");

type LinePathProps = { line: ChartLine; points: (LinePoint | null)[] };

/** The line in one piece per run of values; the round cap turns a lone value into a dot. */
function LinePath({ line, points }: LinePathProps) {
  return lineSegments(points).map((segment, index) => (
    <path
      key={index}
      d={segmentPath(segment)}
      fill="none"
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap={line.dashed ? undefined : "round"}
      strokeDasharray={line.dashed ? DASHES : undefined}
      aria-hidden
      className={strokeOf(line)}
    />
  ));
}

/**
 * Values per training session (#574, #434), hand-built in SVG at the measured width like
 * `PeriodBarChart`. Unlike `Sparkline` the points sit at their date, so a break shows as a gap
 * in time. Hover, tap or ←/→ read a point; the points are one tab stop. A point without a value
 * on the first line gets a small mark on the date axis, so it can still be read.
 */
export default function ExerciseChart({ points, lines, label }: ExerciseChartProps) {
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

  const [first, second] = lines;
  const ticksOf = ({ values, minStep }: ChartLine) => {
    const entered = values.filter((value) => value !== null);
    return niceTicks(Math.min(...entered), Math.max(...entered), minStep);
  };
  const [ticks, secondTicks] = second
    ? alignTicks(ticksOf(first), ticksOf(second))
    : [ticksOf(first), []];
  const left = labelWidth(ticks.map(first.formatTick));
  const right = width - (second ? labelWidth(secondTicks.map(second.formatTick)) : RIGHT);
  const start = points[0].date.getTime();
  const span = points[last].date.getTime() - start;
  const timeToX = (time: number) =>
    span === 0 ? (left + right) / 2 : left + ((time - start) / span) * (right - left);
  const valueToY = (value: number, axis: number[]) =>
    TOP + scaleY(value, { min: axis[0], max: axis[axis.length - 1] }, BASELINE - TOP);
  const coordinatesOf = (line: ChartLine, axis: number[]) =>
    points.map((point, index) => {
      const value = line.values[index];
      return value === null ? null : { x: timeToX(point.date.getTime()), y: valueToY(value, axis) };
    });
  const linePoints = coordinatesOf(first, ticks);
  const coordinates = points.map(
    (point, index) => linePoints[index] ?? { x: timeToX(point.date.getTime()), y: BASELINE },
  );
  const secondCoordinates = second ? coordinatesOf(second, secondTicks) : [];
  const showDots = (right - left) / points.length >= MIN_DOT_GAP;
  const isVisible = (index: number) => showDots || index === last || index === tooltipIndex;
  const radiusOf = (index: number) => (index === last || index === tooltipIndex ? 5 : 3.5);
  const isGap = (index: number) => linePoints[index] === null;
  const gapRadiusOf = (index: number) => (index === tooltipIndex ? 5 : 3);
  const dates = axisDays(points[0].date, points[last].date, width < 420 ? 2 : 4);
  const dateAnchor = (index: number) => {
    if (dates.length === 1) return "middle";
    return index === 0 ? "start" : index === dates.length - 1 ? "end" : "middle";
  };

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
          {ticks.map((tick, index) => (
            <g key={tick} aria-hidden>
              <line
                x1={left}
                x2={right}
                y1={valueToY(tick, ticks)}
                y2={valueToY(tick, ticks)}
                className="stroke-line-strong"
              />
              <text
                x={0}
                y={valueToY(tick, ticks) + 4}
                className="fill-base-content/60 font-mono text-[11px]"
              >
                {first.formatTick(tick)}
              </text>
              {second && (
                <text
                  x={width}
                  y={valueToY(tick, ticks) + 4}
                  textAnchor="end"
                  className="fill-base-content/60 font-mono text-[11px]"
                >
                  {second.formatTick(secondTicks[index])}
                </text>
              )}
            </g>
          ))}
          {dates.map((date, index) => (
            <text
              key={date.getTime()}
              x={timeToX(date.getTime())}
              y={LABEL_Y}
              textAnchor={dateAnchor(index)}
              aria-hidden
              className="fill-base-content/60 font-mono text-[11px]"
            >
              {formatShortDate(date, new Date())}
            </text>
          ))}
          {second && (
            <g aria-hidden>
              <LinePath line={second} points={secondCoordinates} />
              {secondCoordinates.map(
                (point, index) =>
                  point &&
                  isVisible(index) && (
                    <circle
                      key={points[index].key}
                      cx={point.x}
                      cy={point.y}
                      r={radiusOf(index)}
                      strokeWidth={2}
                      className={`stroke-base-200 ${fillOf(second)}`}
                    />
                  ),
              )}
            </g>
          )}
          <LinePath line={first} points={linePoints} />
          {points.map((point, index) => {
            return (
              <circle
                key={point.key}
                ref={(element) => {
                  pointRefs.current[index] = element;
                }}
                cx={coordinates[index].x}
                cy={coordinates[index].y}
                r={isGap(index) ? gapRadiusOf(index) : radiusOf(index)}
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
                className={`outline-none focus-visible:stroke-base-content ${
                  isGap(index)
                    ? "fill-base-200 stroke-base-content/60"
                    : `stroke-base-200 ${fillOf(first)}`
                } ${isVisible(index) ? "" : "opacity-0"}`}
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
