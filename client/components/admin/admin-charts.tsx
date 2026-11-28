"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { AdminStats } from "@/lib/api-types";
import { callsPerDay, count, reportsPerDay } from "@/lib/admin";
import { ADMIN_COPY } from "@/lib/copy";

/**
 * The two charts on `admin-dashboard--01`.
 *
 * Same rules as the trends chart: every colour is a CSS variable written into the SVG, so
 * the theme toggle repaints without React, and animation is left at Recharts' `"auto"`,
 * which switches itself off under `prefers-reduced-motion`.
 *
 * <strong>Neither chart is the accessible version of itself.</strong> Both are named, both
 * keep the arrow-key navigation Recharts' accessibility layer provides, and both point at
 * the "Daily numbers as a table" disclosure below, which holds the same figures as text and
 * is the alternative a reader who wants the numbers should be sent to.
 */

const TICK = { fill: "var(--ink-3)", fontSize: 11, fontFamily: "var(--font-mono)" };
const AXIS_LINE = { stroke: "var(--line)" };

/**
 * The chart's accessible name.
 *
 * Recharts gives the surface `role="application"` and `tabIndex=0` when its accessibility
 * layer is on, and an anonymous `application` is about the least helpful thing a screen
 * reader can meet. Naming it, and saying in the same breath where the plain numbers are,
 * turns it from an obstacle into a choice.
 */
const CHART_LABEL = (title: string) =>
  `${title}. A bar chart. Use the arrow keys to read each day, or open the "${ADMIN_COPY.table.title}" disclosure below for the same figures as text.`;

/** Fewer labels on a phone: 14 dates do not fit in 390px and Recharts overlaps them. */
function tickInterval(points: number, compact: boolean): number {
  if (!compact) return Math.max(0, Math.ceil(points / 8) - 1);
  return Math.max(1, Math.ceil(points / 3) - 1);
}

function ChartFrame({
  title,
  legend,
  tableId,
  children,
}: {
  title: string;
  legend: React.ReactNode;
  tableId: string;
  children: React.ReactElement;
}) {
  return (
    <section className="ms-adminchart">
      <div className="ms-adminchart__head">
        <h2 className="t-title text-ink">{title}</h2>
        <div className="ms-adminchart__legend">{legend}</div>
      </div>

      {/*
        Not `aria-hidden`. It was, and that was a real defect rather than a tidy shortcut:
        Recharts' accessibility layer puts `tabindex="0"` and `role="application"` on the
        surface, so hiding the wrapper produced an element a keyboard user could tab into
        and a screen reader insisted did not exist. axe calls it `aria-hidden-focus` and it
        is right. The chart is named instead, and it keeps the arrow-key navigation Recharts
        gives it for free.
      */}
      <div className="ms-adminchart__plot">
        <ResponsiveContainer width="100%" height={220}>
          {children}
        </ResponsiveContainer>
      </div>

      <p className="sr-only">
        These figures are in the &ldquo;{ADMIN_COPY.table.title}&rdquo; table below.
      </p>
      <a className="sr-only focus:not-sr-only" href={`#${tableId}`}>
        Skip to the daily numbers table
      </a>
    </section>
  );
}

function LegendKey({ colour, label }: { colour: string; label: string }) {
  return (
    <span className="ms-adminchart__key">
      <span className="ms-adminchart__swatch" style={{ background: colour }} aria-hidden="true" />
      {label}
    </span>
  );
}

function Tip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number; color?: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="ms-charttip">
      <p className="ms-charttip__date">{label}</p>
      {payload.map((entry) => (
        <p key={entry.name} className="ms-charttip__value">
          {entry.name}: {count(entry.value ?? 0)}
        </p>
      ))}
    </div>
  );
}

export function CallsChart({
  stats,
  tableId,
  compact,
}: {
  stats: AdminStats;
  tableId: string;
  compact: boolean;
}) {
  const data = callsPerDay(stats);
  const copy = ADMIN_COPY.charts.llm;

  return (
    <ChartFrame
      title={copy.title}
      legend={<LegendKey colour="var(--accent)" label={copy.series} />}
      tableId={tableId}
    >
      <BarChart
        data={data}
        margin={{ top: 16, right: 8, bottom: 0, left: -16 }}
        aria-label={CHART_LABEL(copy.title)}
      >
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis
          dataKey="label"
          tick={TICK}
          axisLine={AXIS_LINE}
          tickLine={false}
          interval={tickInterval(data.length, compact)}
        />
        <YAxis tick={TICK} axisLine={false} tickLine={false} width={44} />
        <Tooltip content={<Tip />} cursor={{ fill: "var(--surface-2)" }} />
        {/*
          `ifOverflow="extendDomain"` is load-bearing. Recharts discards a reference line
          outside the domain by default, so on any range where no day came near the cap the
          line would simply not be drawn — removing the context exactly when the news is good.
        */}
        <ReferenceLine
          y={stats.dailyLlmCap}
          ifOverflow="extendDomain"
          stroke="var(--status-warn)"
          strokeDasharray="4 4"
          label={{
            value: copy.cap(count(stats.dailyLlmCap)),
            position: "insideTopRight",
            fill: "var(--status-warn)",
            fontSize: 11,
            fontFamily: "var(--font-mono)",
          }}
        />
        <Bar dataKey="llmCalls" name={copy.series} fill="var(--accent)" radius={[2, 2, 0, 0]} />
      </BarChart>
    </ChartFrame>
  );
}

export function ReportsChart({
  stats,
  tableId,
  compact,
}: {
  stats: AdminStats;
  tableId: string;
  compact: boolean;
}) {
  const data = reportsPerDay(stats);
  const copy = ADMIN_COPY.charts.reports;

  return (
    <ChartFrame
      title={copy.title}
      legend={
        <>
          <LegendKey colour="var(--accent)" label={copy.finished} />
          <LegendKey colour="var(--status-warn)" label={copy.failed} />
        </>
      }
      tableId={tableId}
    >
      <BarChart
        data={data}
        margin={{ top: 16, right: 8, bottom: 0, left: -16 }}
        aria-label={CHART_LABEL(copy.title)}
      >
        <CartesianGrid stroke="var(--line)" vertical={false} />
        <XAxis
          dataKey="label"
          tick={TICK}
          axisLine={AXIS_LINE}
          tickLine={false}
          interval={tickInterval(data.length, compact)}
        />
        <YAxis tick={TICK} axisLine={false} tickLine={false} width={44} />
        <Tooltip content={<Tip />} cursor={{ fill: "var(--surface-2)" }} />
        {/* Same `stackId`, so the two sum to the reports created that day. Failed sits on
            top because it is the part being looked for. */}
        <Bar dataKey="finished" stackId="reports" name={copy.finished} fill="var(--accent)" />
        <Bar
          dataKey="failed"
          stackId="reports"
          name={copy.failed}
          fill="var(--status-warn)"
          radius={[2, 2, 0, 0]}
        />
      </BarChart>
    </ChartFrame>
  );
}
