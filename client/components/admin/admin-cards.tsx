"use client";

import { useEffect, useState } from "react";

import type { AdminStats } from "@/lib/api-types";
import {
  CAP_WARNING_PERCENT,
  count,
  percent,
  rangeTotals,
  todayCalls,
  untilUtcMidnight,
  wholePercent,
} from "@/lib/admin";
import { ADMIN_COPY } from "@/lib/copy";

/**
 * The six cards across the top of `admin-dashboard--01`.
 *
 * Five are the mockup's. The sixth, Chat, is D4 — the chat counters became readable in
 * contract 2.7 and had nowhere to go — and is styled like the other five rather than given a
 * look of its own.
 */

const COPY = ADMIN_COPY.cards;

function AdminCard({
  label,
  value,
  unit,
  children,
  wide,
}: {
  label: string;
  value: string;
  /** The grey words that sit on the baseline beside the number ("of 500 daily cap"). */
  unit?: string;
  children?: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={wide ? "ms-admincard ms-admincard--wide" : "ms-admincard"}>
      <p className="ms-admincard__label">{label}</p>
      <p className="ms-admincard__value">
        {/* The number is its own element so it is one readable thing, rather than a text
            node glued to the grey words beside it. */}
        <span className="ms-admincard__number">{value}</span>
        {unit && <span className="ms-admincard__unit"> {unit}</span>}
      </p>
      {children}
    </div>
  );
}

/** The cap bar. Warning colour from 80% — the point at which the day may not finish. */
function CapBar({ used }: { used: number }) {
  return (
    <div
      className="ms-adminbar ms-adminbar--cap"
      data-warn={used >= CAP_WARNING_PERCENT ? "true" : undefined}
    >
      <span className="ms-adminbar__fill" style={{ width: `${Math.min(100, used)}%` }} />
    </div>
  );
}

/**
 * "resets at midnight UTC, in 6 h 12 min", recomputed each minute.
 *
 * The clock is read inside an effect rather than during render, so the component stays
 * idempotent and the countdown keeps moving while the page sits open.
 */
function CapNote({ used }: { used: number }) {
  const [countdown, setCountdown] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setCountdown(untilUtcMidnight(new Date()));
    update();
    const timer = setInterval(update, 60_000);
    return () => clearInterval(timer);
  }, []);

  if (countdown === null) return null;
  return <p className="ms-admincard__note">{COPY.llm.used(String(used), countdown)}</p>;
}

export function AdminCards({ stats }: { stats: AdminStats }) {
  const totals = rangeTotals(stats);
  const calls = todayCalls(stats);
  const used = wholePercent(calls, stats.dailyLlmCap);

  return (
    <div className="ms-admincards">
      <AdminCard
        label={COPY.llm.label}
        value={count(calls)}
        unit={COPY.llm.ofCap(count(stats.dailyLlmCap))}
        wide
      >
        <CapBar used={used} />
        <CapNote used={used} />
      </AdminCard>

      <AdminCard label={COPY.reports.label} value={count(totals.created)}>
        <p className="ms-admincard__note">
          {COPY.reports.failed(count(totals.failed), percent(totals.failed, totals.created))}
        </p>
      </AdminCard>

      <AdminCard label={COPY.users.label} value={count(stats.users.total)}>
        <p className="ms-admincard__note">{COPY.users.active(count(stats.users.activeLast7Days))}</p>
      </AdminCard>

      <AdminCard
        label={COPY.stored.label}
        value={count(stats.activeReports.guest + stats.activeReports.user)}
      >
        <p className="ms-admincard__note">
          {COPY.stored.split(count(stats.activeReports.guest), count(stats.activeReports.user))}
        </p>
      </AdminCard>

      <AdminCard label={COPY.rateLimited.label} value={count(totals.rateLimited)}>
        <p className="ms-admincard__note">
          {COPY.rateLimited.conflicts(count(totals.maskingConflicts))}
        </p>
      </AdminCard>

      <AdminCard
        label={COPY.chat.label}
        value={count(stats.chat.answers)}
        unit={COPY.chat.answersUnit}
      >
        <p className="ms-admincard__note">
          {COPY.chat.breakdown(
            count(stats.chat.cacheHits),
            count(stats.chat.declined),
            count(stats.chat.notInContext),
          )}
        </p>
        {/*
          Only when it is not zero, and then in the warning colour.
          A permanent "0 stopped by the number guard" would teach the reader to skip the line,
          which is the one line on this page that should never be skipped: it rising means the
          model is quoting numbers that are not on the report.
        */}
        {stats.chat.numberStops > 0 && (
          <p className="ms-admincard__note ms-admincard__note--warn">
            {/*
              A warning dot beside full-strength text, not coloured text.

              D4 asks for "the warning colour", and the literal reading fails twice over.
              `--status-warn` measures 4.15:1 against the light theme's white card — under
              the 4.5:1 that AA wants of body text — and the token's own entry in
              `tokens.json` describes it as the pulsing status *dot*, "always beside the
              word", never as a text colour. Colour alone would carry the meaning either
              way, which is its own failure. The dot keeps the hue where it is legible, the
              sentence stays readable, and the line still catches the eye.
            */}
            <span className="ms-admincard__warndot" aria-hidden="true" />
            {COPY.chat.numberStops(count(stats.chat.numberStops))}
          </p>
        )}
      </AdminCard>
    </div>
  );
}
