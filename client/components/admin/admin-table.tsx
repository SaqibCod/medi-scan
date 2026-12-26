import type { AdminStats } from "@/lib/api-types";
import { count, tableRows, utcDay } from "@/lib/admin";
import { ADMIN_COPY } from "@/lib/copy";

/**
 * "Daily numbers as a table" — a closed disclosure, and the accessible alternative to both
 * charts (LLD 3, D6).
 *
 * A native `<details>` rather than a built widget: it is open to find-on-page in some
 * browsers, it works with no JavaScript, and its summary is already a button to a screen
 * reader. Nothing here needed inventing.
 *
 * Every per-day field is a column, the new ones included, so the table really is the whole
 * response and not a readable-looking subset of it.
 */

const COLUMNS = [
  { key: "llmCalls", label: ADMIN_COPY.table.columns.llmCalls },
  { key: "inputTokens", label: ADMIN_COPY.table.columns.inputTokens },
  { key: "outputTokens", label: ADMIN_COPY.table.columns.outputTokens },
  { key: "reportsCreated", label: ADMIN_COPY.table.columns.reportsCreated },
  { key: "reportsFailed", label: ADMIN_COPY.table.columns.reportsFailed },
  { key: "rateLimitRejections", label: ADMIN_COPY.table.columns.rateLimitRejections },
  { key: "maskingConflicts", label: ADMIN_COPY.table.columns.maskingConflicts },
  { key: "chatAnswers", label: ADMIN_COPY.table.columns.chatAnswers },
  { key: "chatCacheHits", label: ADMIN_COPY.table.columns.chatCacheHits },
  { key: "chatDeclined", label: ADMIN_COPY.table.columns.chatDeclined },
  { key: "chatNotInContext", label: ADMIN_COPY.table.columns.chatNotInContext },
  { key: "chatNumberStops", label: ADMIN_COPY.table.columns.chatNumberStops },
  { key: "ocrLowConfidenceValues", label: ADMIN_COPY.table.columns.ocrLowConfidenceValues },
] as const;

export function AdminTable({ stats, id }: { stats: AdminStats; id: string }) {
  const rows = tableRows(stats);
  const copy = ADMIN_COPY.table;

  return (
    <details className="ms-admintable" id={id}>
      <summary className="ms-admintable__summary">
        <span className="t-title text-ink">{copy.title}</span>
        <span className="t-meta text-ink-3">{copy.rows(rows.length)}</span>
      </summary>

      {/*
        Scrolls inside its own card on a phone. The page itself never scrolls sideways,
        which is what `--02` shows and what the e2e test asserts.

        `tabIndex` and the region role are what make that scrolling reachable without a
        mouse. Fourteen columns do not fit in 390px, and a scroll container with nothing
        focusable inside it is a part of the page a keyboard user simply cannot reach —
        axe calls it `scrollable-region-focusable`. Naming the region keeps the new tab
        stop from being an anonymous one.
      */}
      <div
        className="ms-tablewrap"
        tabIndex={0}
        role="region"
        aria-label={`${copy.title}, scrollable`}
      >
        <table className="ms-trendtable">
          <caption className="sr-only">{copy.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{copy.columns.date}</th>
              {COLUMNS.map((column) => (
                <th key={column.key} scope="col">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.date}>
                <th scope="row" className="t-data whitespace-nowrap">
                  {utcDay(row.date)}
                </th>
                {COLUMNS.map((column) => (
                  <td key={column.key} className="t-data">
                    {count(row[column.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
