import type { AdminStats } from "@/lib/api-types";
import { count, failureRows, hasPhotoData, processingRows, seconds } from "@/lib/admin";
import { ADMIN_COPY } from "@/lib/copy";

/**
 * The two list cards on `admin-dashboard--01`: failures by reason, and processing time.
 *
 * The bars are proportional to the largest row, not to a total, because the question each
 * list answers is "which of these is the big one", not "what share of a whole is this".
 */

function ProportionBar({ value, max, tone }: { value: number; max: number; tone: "warn" | "accent" }) {
  const width = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  return (
    <div className={`ms-adminbar ms-adminbar--${tone}`}>
      <span className="ms-adminbar__fill" style={{ width: `${width}%` }} />
    </div>
  );
}

export function FailureList({ stats }: { stats: AdminStats }) {
  const rows = failureRows(stats);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const max = rows[0]?.count ?? 0;
  const copy = ADMIN_COPY.failures;

  return (
    <section className="ms-adminlist">
      <div className="ms-adminlist__head">
        <h2 className="t-title text-ink">{copy.title}</h2>
        <p className="t-meta text-ink-3">{copy.total(count(total))}</p>
      </div>

      {rows.length === 0 ? (
        <p className="t-body-s mt-space-5 text-ink-3">{copy.none}</p>
      ) : (
        <ul className="ms-adminlist__rows">
          {rows.map((row) => (
            <li key={row.code} className="ms-adminrow">
              <div className="ms-adminrow__label">
                <span className="t-data text-ink">{row.code}</span>
                <span className="t-body-s text-ink-3">{row.reason}</span>
              </div>
              <ProportionBar value={row.count} max={max} tone="warn" />
              <span className="ms-adminrow__count t-data text-ink">{count(row.count)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ProcessingList({ stats }: { stats: AdminStats }) {
  const rows = processingRows(stats);
  const max = rows[0]?.ms ?? 0;
  const copy = ADMIN_COPY.processing;

  return (
    <section className="ms-adminlist">
      <div className="ms-adminlist__head">
        <h2 className="t-title text-ink">{copy.title}</h2>
        <p className="t-meta text-ink-3">{copy.bySource}</p>
      </div>

      {rows.length === 0 ? (
        <p className="t-body-s mt-space-5 text-ink-3">{copy.none}</p>
      ) : (
        <ul className="ms-adminlist__rows">
          {rows.map((row) => (
            <li key={row.source} className="ms-adminrow">
              <div className="ms-adminrow__label">
                <span className="t-body-s text-ink">{row.label}</span>
              </div>
              <ProportionBar value={row.ms} max={max} tone="accent" />
              <span className="ms-adminrow__count t-data text-ink">{seconds(row.ms)} s</span>
            </li>
          ))}
        </ul>
      )}

      {/* The mockup's note. A zero here would claim photos are instant; the note says there
          is nothing to report, which is the true statement. */}
      {!hasPhotoData(stats) && <p className="t-caption mt-space-5 text-ink-3">{copy.noPhotos}</p>}

      {/* D4: the OCR safety number belongs on the card where photo timings are read. */}
      <p className="t-caption mt-space-4 text-ink-3">
        {copy.ocrUnclear(count(stats.ocrLowConfidenceValues))}
      </p>
    </section>
  );
}
