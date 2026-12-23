"use client";

import { useEffect, useRef, useState } from "react";
import { APP_LOCALE } from "@/lib/constants/locale";
import type { DayCount } from "@/features/stats/lib/stats";

/** The full chart with values and axis labels, and the small one inside a stat card. */
const SIZES = {
  full: { height: 150, top: 18, baseline: 116 },
  compact: { height: 46, top: 0, baseline: 46 },
} as const;
const LABEL_Y = 136;
const MIN_BAR = 3;
/** Up to this many bars there is room for the value above each one. */
const MAX_VALUE_LABELS = 12;
/** More weeks than this get month names instead of dates on the axis. */
const MAX_DATED_WEEKS = 26;
/** Room one date label needs, in px. */
const DATE_LABEL_WIDTH = 76;
/** Room one month label needs, in px. */
const MONTH_LABEL_WIDTH = 34;
/** The shortest month in weeks. */
const WEEKS_PER_MONTH = 4;

type PeriodBarChartProps = {
  series: DayCount[];
  /** "day": one bar per day (7/30 days). "week": one bar per week. */
  unit: "day" | "week";
  /** Accessible name of the chart, e.g. "Completed tasks per day". */
  label: string;
  /** A bar's value in words, e.g. "3 tasks". */
  formatValue: (value: number) => string;
  /** Only the bars, for a stat card (#574). */
  compact?: boolean;
};

const fmt = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString(APP_LOCALE, options);

function describe(entry: DayCount, unit: "day" | "week", formatValue: (value: number) => string) {
  const value = formatValue(entry.count);
  return unit === "day"
    ? `${value} · ${fmt(entry.date, { weekday: "short", day: "numeric", month: "short" })}`
    : `${value} · week of ${fmt(entry.date, { day: "numeric", month: "short" })}`;
}

/** Axis label under bar `index`, or null to leave it blank (avoids crowding). */
function axisLabel(
  series: DayCount[],
  index: number,
  unit: "day" | "week",
  slot: number,
): string | null {
  const entry = series[index];
  const isLast = index === series.length - 1;
  if (unit === "week" && series.length <= MAX_DATED_WEEKS) {
    if (isLast) return "This week";
    const every = Math.max(1, Math.ceil(DATE_LABEL_WIDTH / slot));
    return (series.length - 1 - index) % every === 0
      ? fmt(entry.date, { day: "numeric", month: "short" })
      : null;
  }
  if (unit === "week") {
    const month = entry.date.getMonth();
    // A month that starts too close to the end, or ends too soon after the start, has no room.
    if ((series.length - index) * slot < MONTH_LABEL_WIDTH) return null;
    const next = series[index + Math.ceil(MONTH_LABEL_WIDTH / slot)];
    const isFirstOfMonth =
      index === 0 ? next?.date.getMonth() === month : series[index - 1].date.getMonth() !== month;
    // On a narrow chart only every second month fits.
    const isShown = slot * WEEKS_PER_MONTH >= MONTH_LABEL_WIDTH || month % 2 === 0;
    return isFirstOfMonth && isShown ? fmt(entry.date, { month: "short" }) : null;
  }
  if (series.length <= 7) return isLast ? "Today" : fmt(entry.date, { weekday: "short" });
  // 30 days: every fifth day, counted back from today so today is labelled.
  if ((series.length - 1 - index) % 5 !== 0) return null;
  return isLast ? "Today" : fmt(entry.date, { day: "numeric", month: "short" });
}

/** Where an axis label starts, so the first and last one stay inside the chart. */
function labelPosition(center: number, width: number, text: string) {
  const half = text.length * 3.4;
  if (center + half > width) return { x: width, textAnchor: "end" as const };
  if (center - half < 0) return { x: 0, textAnchor: "start" as const };
  return { x: center, textAnchor: "middle" as const };
}

/**
 * Bars per day or per week on the stats pages (#217, #574), hand-built in
 * SVG at the container's measured width (a ResizeObserver keeps it sharp
 * instead of stretching a viewBox). The newest bar — today or this week —
 * is drawn in the full accent color. Counts show above the bars when there are few
 * enough to read; otherwise hover or focus a bar for its tooltip. Like the
 * heatmap, the bars are one tab stop with ←/→ to move.
 */
export default function PeriodBarChart({
  series,
  unit,
  label: chartLabel,
  formatValue,
  compact = false,
}: PeriodBarChartProps) {
  const { height: chartHeight, top, baseline } = SIZES[compact ? "compact" : "full"];
  const wrapperRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<(SVGRectElement | null)[]>([]);
  const [width, setWidth] = useState(0);
  const [focusIndex, setFocusIndex] = useState(series.length - 1);
  const [tooltipIndex, setTooltipIndex] = useState<number | null>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  const last = series.length - 1;
  const active = Math.min(focusIndex, last);
  const max = Math.max(1, ...series.map((entry) => entry.count));
  const slot = series.length > 0 ? width / series.length : 0;
  const barWidth = Math.max(2, Math.min(40, slot * (series.length <= 7 ? 0.62 : 0.7)));
  const showValues = !compact && series.length <= MAX_VALUE_LABELS;
  const barX = (index: number) => index * slot + (slot - barWidth) / 2;
  const barHeight = (count: number) =>
    count === 0 ? 2 : Math.max(MIN_BAR, (count / max) * (baseline - top));

  function moveFocus(next: number) {
    const clamped = Math.max(0, Math.min(last, next));
    setFocusIndex(clamped);
    setTooltipIndex(clamped);
    barRefs.current[clamped]?.focus();
  }

  const tooltipEntry = tooltipIndex === null ? null : series[tooltipIndex];

  return (
    <div ref={wrapperRef} className="relative w-full" style={{ height: chartHeight }}>
      {width > 0 && (
        <svg width={width} height={chartHeight} role="list" aria-label={chartLabel}>
          {!compact && (
            <line
              x1={0}
              x2={width}
              y1={baseline + 0.5}
              y2={baseline + 0.5}
              className="stroke-line-strong"
              aria-hidden
            />
          )}
          {series.map((entry, index) => {
            const height = barHeight(entry.count);
            const x = barX(index);
            const isNewest = index === last;
            const label = compact ? null : axisLabel(series, index, unit, slot);
            const position =
              unit === "week" && series.length > MAX_DATED_WEEKS
                ? { x, textAnchor: "start" as const }
                : labelPosition(x + barWidth / 2, width, label ?? "");
            return (
              <g key={entry.key}>
                <rect
                  ref={(element) => {
                    barRefs.current[index] = element;
                  }}
                  x={x}
                  y={baseline - height}
                  width={barWidth}
                  height={height}
                  rx={Math.min(6, barWidth / 3)}
                  fill={
                    isNewest
                      ? "var(--mm-data-4)"
                      : entry.count > 0
                        ? "var(--mm-data-2)"
                        : "var(--mm-track)"
                  }
                  role="listitem"
                  aria-label={describe(entry, unit, formatValue)}
                  tabIndex={index === active ? 0 : -1}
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
                  onMouseEnter={() => setTooltipIndex(index)}
                  onMouseLeave={() => setTooltipIndex(null)}
                  className="outline-none focus-visible:stroke-accent focus-visible:stroke-2"
                />
                {showValues && entry.count > 0 && (
                  <text
                    x={x + barWidth / 2}
                    y={baseline - height - 6}
                    textAnchor="middle"
                    aria-hidden
                    className="fill-base-content/60 font-mono text-[11px]"
                  >
                    {entry.count}
                  </text>
                )}
                {label && (
                  <text
                    {...position}
                    y={LABEL_Y}
                    aria-hidden
                    className={`font-mono text-[11px] ${
                      label === "Today" || label === "This week"
                        ? "fill-accent"
                        : "fill-base-content/40"
                    }`}
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}

      {tooltipEntry && tooltipIndex !== null && (
        <div
          role="presentation"
          className="pointer-events-none absolute z-10 rounded-lg border border-line-strong bg-base-300 px-2 py-1 font-mono text-[11px] whitespace-nowrap shadow-overlay"
          style={{
            left: barX(tooltipIndex) + barWidth / 2,
            top: baseline - barHeight(tooltipEntry.count) - (showValues ? 22 : 6),
            // Shifted by its place in the chart, so it never leaves the card at the edges.
            transform: `translate(-${((tooltipIndex + 0.5) / series.length) * 100}%, -100%)`,
          }}
        >
          {describe(tooltipEntry, unit, formatValue)}
        </div>
      )}
    </div>
  );
}
