"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { SignInCard } from "@/components/auth/sign-in-card";
import { Button, Eyebrow, IconButton, Tabs } from "@/components/ds";
import { ForbiddenScreen } from "@/components/system/screens";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import type { AdminStats } from "@/lib/api-types";
import { useAuth } from "@/lib/auth/provider";
import { ADMIN_COPY } from "@/lib/copy";
import { DEFAULT_RANGE, RANGES, parseRange, utcRange } from "@/lib/admin";
import { queryKeys } from "@/lib/query-client";
import { COMPACT, useMediaQuery } from "@/lib/use-media-query";
import { AdminCards } from "./admin-cards";
import { CallsChart, ReportsChart } from "./admin-charts";
import { FailureList, ProcessingList } from "./admin-lists";
import { AdminTable } from "./admin-table";

/**
 * The admin dashboard (`/admin`) — 7d LLD 3.
 *
 * <strong>Three ways in, three answers (D2).</strong> A guest sees the sign-in card the
 * Account and Trends pages use. A signed-in non-admin sees the 403 screen. An admin sees the
 * numbers. None of that is the protection: `/api/admin/**` requires the role, so a page that
 * guessed wrong would show an error, never data. Hiding the link is courtesy; the server is
 * the rule.
 *
 * <strong>Everything rendered here is a count.</strong> The response has no field that could
 * name a report or a person (contract 6), and the footer says so where the next person to
 * extend this page will read it.
 */

const REFRESH_MS = 60_000;

export function AdminView() {
  const router = useRouter();
  const params = useSearchParams();
  const { state, user } = useAuth();

  const days = parseRange(params.get("days"));
  const tableId = useId();

  const stats = useQuery({
    queryKey: queryKeys.adminStats(days),
    queryFn: ({ signal }) =>
      api.get<AdminStats>(`/api/admin/stats?days=${days}`, { auth: "auto", signal }),
    enabled: state.status === "SIGNED_IN",
    // Only while the tab is in front: a dashboard left open in a background tab should not
    // keep asking a 2 GB box for numbers nobody is looking at.
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const setDays = useCallback(
    (value: string) => {
      const next = Number(value);
      router.replace(next === DEFAULT_RANGE ? "/admin" : `/admin?days=${next}`, { scroll: false });
    },
    [router],
  );

  if (state.status === "RESOLVING" || state.status === "SIGNING_IN") {
    return <AdminSkeleton />;
  }

  if (!user) {
    return (
      <div className="py-space-9">
        <Head days={days} onDays={setDays} stats={undefined} updatedAt={undefined} onRefresh={undefined} />
        <div className="mt-space-8">
          <SignInCard
            eyebrow={ADMIN_COPY.eyebrow}
            headline={ADMIN_COPY.signedOut.headline}
            body={ADMIN_COPY.signedOut.body}
          />
        </div>
      </div>
    );
  }

  // Both the role we were told and the answer we were given. The first keeps a normal user
  // from watching an empty dashboard load; the second is what actually decides.
  if (user.role !== "ADMIN" || (stats.error instanceof ApiError && stats.error.code === "FORBIDDEN")) {
    return <ForbiddenScreen />;
  }

  return (
    <div className="py-space-9">
      <Head
        days={days}
        onDays={setDays}
        stats={stats.data}
        updatedAt={stats.dataUpdatedAt}
        onRefresh={() => void stats.refetch()}
      />

      {stats.isPending && <AdminSkeleton bare />}

      {stats.isError && !stats.isPending && (
        <div className="ms-adminerror">
          <h2 className="t-title text-ink">{ADMIN_COPY.error.title}</h2>
          <p className="t-body-s mt-space-3 text-ink-2">{ADMIN_COPY.error.body}</p>
          <div className="mt-space-5">
            <Button onClick={() => void stats.refetch()} variant="outline">
              {ADMIN_COPY.error.retry}
            </Button>
          </div>
        </div>
      )}

      {stats.data && <Dashboard stats={stats.data} tableId={tableId} />}
    </div>
  );
}

function Dashboard({ stats, tableId }: { stats: AdminStats; tableId: string }) {
  // Phones get fewer x-axis labels. Matched to the `--02` breakpoint, not to a device.
  const compact = useMediaQuery(COMPACT);

  return (
    <>
      <div className="mt-space-7">
        <AdminCards stats={stats} />
      </div>

      <div className="ms-admingrid">
        <CallsChart stats={stats} tableId={tableId} compact={compact} />
        <ReportsChart stats={stats} tableId={tableId} compact={compact} />
      </div>

      <div className="ms-admingrid">
        <FailureList stats={stats} />
        <ProcessingList stats={stats} />
      </div>

      <div className="mt-space-6">
        <AdminTable stats={stats} id={tableId} />
      </div>

      <p className="t-caption mt-space-7 text-ink-3">{ADMIN_COPY.footer}</p>
    </>
  );
}

/** Eyebrow, headline, range tabs, refresh, and the UTC range line with the ticker. */
function Head({
  days,
  onDays,
  stats,
  updatedAt,
  onRefresh,
}: {
  days: number;
  onDays: (value: string) => void;
  stats: AdminStats | undefined;
  updatedAt: number | undefined;
  onRefresh: (() => void) | undefined;
}) {
  return (
    <header className="ms-adminhead">
      <div>
        <Eyebrow>{ADMIN_COPY.eyebrow}</Eyebrow>
        <h1 className="t-display-m mt-space-4 text-ink">
          {ADMIN_COPY.headline}
          <br />
          <span className="text-faint">{ADMIN_COPY.headlineFaint}</span>
        </h1>
      </div>

      <div className="ms-adminhead__controls">
        <div className="ms-adminhead__tabs">
          <Tabs
            label="Range"
            items={RANGES.map((range) => ({
              value: String(range),
              label: ADMIN_COPY.rangeLabel(range),
            }))}
            value={String(days)}
            onChange={onDays}
          />
          {onRefresh && <IconButton icon="clock" label={ADMIN_COPY.refresh} onClick={onRefresh} />}
        </div>

        {stats && (
          <p className="ms-adminhead__meta t-data text-ink-3">
            {utcRange(stats.from, stats.to)} · UTC · <UpdatedTicker since={updatedAt} />
          </p>
        )}
      </div>
    </header>
  );
}

/**
 * "updated 21 s ago", ticking.
 *
 * Its own component so the second-by-second re-render stops here instead of redrawing two
 * Recharts SVGs every second.
 */
function UpdatedTicker({ since }: { since: number | undefined }) {
  const [seconds, setSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!since) return;

    // Read the clock in the effect, never during render: a render that happens to run twice
    // would otherwise produce two different answers (`react-hooks/purity`).
    const update = () => setSeconds(Math.max(0, Math.round((Date.now() - since) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [since]);

  if (seconds === null) return null;

  // Not a live region: it changes every second and would never stop talking. The refresh
  // button beside it is how someone who cannot see it asks for fresh numbers.
  return <span aria-hidden="true">{ADMIN_COPY.updated(seconds)}</span>;
}

/** Card-shaped skeletons, so the layout does not jump when the numbers land. */
function AdminSkeleton({ bare }: { bare?: boolean }) {
  const cards = (
    <>
      <div className="mt-space-7">
        <div className="ms-admincards">
          {Array.from({ length: 6 }, (_, i) => (
            <div
              key={i}
              className={i === 0 ? "ms-admincard ms-admincard--wide" : "ms-admincard"}
              aria-hidden="true"
            >
              <span className="ms-skeleton ms-skeleton--label" />
              <span className="ms-skeleton ms-skeleton--value" />
              <span className="ms-skeleton ms-skeleton--note" />
            </div>
          ))}
        </div>
      </div>
      <div className="ms-admingrid">
        <div className="ms-adminchart" aria-hidden="true">
          <span className="ms-skeleton ms-skeleton--chart" />
        </div>
        <div className="ms-adminchart" aria-hidden="true">
          <span className="ms-skeleton ms-skeleton--chart" />
        </div>
      </div>

      {/*
        The lists and the table are reserved too, not just the cards and the charts.
        Stopping the skeleton after the charts left the second half of the page to appear
        all at once, which moved the footer and everything above it: a measured CLS of
        0.44 on a cold load, the worst figure in the app. A skeleton that covers less than
        the page it stands in for is a layout shift with extra steps.
      */}
      <div className="ms-admingrid">
        <div className="ms-adminlist" aria-hidden="true">
          <span className="ms-skeleton ms-skeleton--list" />
        </div>
        <div className="ms-adminlist" aria-hidden="true">
          <span className="ms-skeleton ms-skeleton--list" />
        </div>
      </div>

      <div className="mt-space-6">
        <div className="ms-admintable" aria-hidden="true">
          <div className="ms-admintable__summary">
            <span className="ms-skeleton ms-skeleton--summary" />
          </div>
        </div>
      </div>

      {/* The real sentence, so it reserves the real height — and `aria-hidden`, so a
          screen reader is not read the page's footer twice. */}
      <p className="t-caption mt-space-7 invisible" aria-hidden="true">
        {ADMIN_COPY.footer}
      </p>
    </>
  );

  if (bare) return cards;

  return (
    <div className="py-space-9">
      <p className="sr-only" role="status">
        Loading the usage dashboard.
      </p>
      {cards}
    </div>
  );
}
