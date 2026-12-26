import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AdminView } from "@/components/admin/admin-view";
import { NoticeProvider } from "@/components/notices/notice-provider";
import { ToastProvider } from "@/components/notices/toaster";
import type { AdminStats } from "@/lib/api-types";
import { AuthProvider } from "@/lib/auth/provider";
import { resetAuthChannelForTests } from "@/lib/auth/channel";
import { resetGoogleForTests } from "@/lib/auth/google";
import { resetRefreshForTests } from "@/lib/auth/refresh";
import { REFRESH_STORAGE_KEY, resetTokensForTests } from "@/lib/auth/tokens";
import { resetBackendStatusForTests } from "@/lib/backend-status";
import { resetGuestSessionForTests } from "@/lib/guest-session";
import { createQueryClient } from "@/lib/query-client";

/**
 * The admin dashboard (7d LLD 8).
 *
 * jsdom has no layout, so Recharts draws nothing — which is the right division of labour.
 * These cover who may see the page, what the cards say, and the parts a reader interacts
 * with. The plot itself is covered by `lib/admin.test.ts` and the e2e screenshots.
 */

const replace = vi.fn();
let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: replace, replace, prefetch: () => {} }),
  useSearchParams: () => search,
  usePathname: () => "/admin",
}));

vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  CAN_SIGN_IN: true,
  FEATURE_SIGNIN: true,
  GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com",
}));

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function tokenResponse(role: "USER" | "ADMIN") {
  return {
    accessToken: "access-1",
    accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    refreshToken: "refresh-1",
    refreshTokenExpiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    user: { id: "u1", displayName: "Saq", role, createdAt: "2026-10-02T09:30:00Z" },
  };
}

function day(date: string, over: Partial<AdminStats["days"][number]> = {}) {
  return {
    date,
    llmCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    reportsCreated: 0,
    reportsFailed: 0,
    rateLimitRejections: 0,
    maskingConflicts: 0,
    chatAnswers: 0,
    chatCacheHits: 0,
    chatDeclined: 0,
    chatNotInContext: 0,
    chatNumberStops: 0,
    ocrLowConfidenceValues: 0,
    ...over,
  };
}

function statsBody(over: Partial<AdminStats> = {}): AdminStats {
  return {
    from: "2026-10-08",
    to: "2026-10-21",
    dailyLlmCap: 500,
    days: [
      day("2026-10-20", { llmCalls: 100, reportsCreated: 600, reportsFailed: 40 }),
      day("2026-10-21", { llmCalls: 212, reportsCreated: 433, reportsFailed: 25 }),
    ],
    failuresByCode: { UNREADABLE: 27, NO_RESULTS_FOUND: 13 },
    avgProcessingMsBySource: { PDF: 6200, TEXT: 4100 },
    users: { total: 37, activeLast7Days: 12 },
    activeReports: { guest: 18, user: 95 },
    chat: { answers: 140, cacheHits: 31, declined: 9, notInContext: 14, numberStops: 0 },
    ocrLowConfidenceValues: 22,
    ...over,
  };
}

function installFakeGoogle() {
  window.google = {
    accounts: {
      id: {
        initialize() {},
        prompt() {},
        renderButton(parent: HTMLElement) {
          const button = document.createElement("button");
          button.textContent = "Sign in with Google";
          parent.appendChild(button);
        },
        disableAutoSelect() {},
      },
    },
  };
}

let fetchMock: ReturnType<typeof vi.fn>;
let statsRequests: string[] = [];

function serve(options: { role?: "USER" | "ADMIN"; stats?: AdminStats; status?: number } = {}) {
  fetchMock.mockImplementation((url: string) => {
    const target = String(url);

    if (target.includes("/actuator/health")) return Promise.resolve(json(200, { status: "UP" }));
    if (target.includes("/api/auth/refresh")) {
      return Promise.resolve(json(200, tokenResponse(options.role ?? "ADMIN")));
    }
    if (target.includes("/api/admin/stats")) {
      statsRequests.push(target);
      if (options.status && options.status !== 200) {
        return Promise.resolve(
          json(options.status, {
            code: options.status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR",
            title: "No",
            status: options.status,
            detail: "",
            requestId: "r1",
            type: "about:blank",
          }),
        );
      }
      return Promise.resolve(json(200, options.stats ?? statsBody()));
    }

    return Promise.resolve(json(200, {}));
  });
}

function renderAdmin() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <NoticeProvider>
        <ToastProvider>
          <AuthProvider clientId="test-client-id.apps.googleusercontent.com">
            <AdminView />
          </AuthProvider>
        </ToastProvider>
      </NoticeProvider>
    </QueryClientProvider>,
  );
}

function signedIn() {
  window.sessionStorage.setItem(REFRESH_STORAGE_KEY, "refresh-0");
}

/**
 * One card, by the label above its number.
 *
 * Scoped rather than global, because the same figure appears again in the daily table —
 * which is the point of the table, and would otherwise make every card assertion ambiguous.
 */
function card(label: string) {
  const element = screen.getByText(label).closest(".ms-admincard");
  if (!element) throw new Error(`No card labelled "${label}"`);
  return within(element as HTMLElement);
}

/**
 * Waits for the numbers themselves.
 *
 * Not the heading, which renders while the request is still in flight — and not the footer
 * either, which the loading skeleton now also renders (invisibly) to reserve its height.
 * A figure that only exists once the response has arrived is the only honest signal.
 */
async function loaded() {
  return screen.findByText("18 guest · 95 signed-in");
}

beforeEach(() => {
  replace.mockClear();
  statsRequests = [];
  search = new URLSearchParams();
  resetTokensForTests();
  resetRefreshForTests();
  resetGuestSessionForTests();
  resetGoogleForTests();
  resetAuthChannelForTests();
  resetBackendStatusForTests();
  installFakeGoogle();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  serve();
});

describe("who may see the dashboard (D2)", () => {
  it("offers a guest the sign-in card, and asks the API for nothing", async () => {
    renderAdmin();

    expect(await screen.findByText("Sign in to see the dashboard.")).toBeInTheDocument();
    expect(statsRequests).toEqual([]);
  });

  it("shows a signed-in non-admin the 403 screen", async () => {
    serve({ role: "USER" });
    signedIn();
    renderAdmin();

    expect(await screen.findByText("This page is for admins only.")).toBeInTheDocument();
  });

  // The role we were told is a hint; the answer we were given is the rule. A token that
  // claims ADMIN against a server that disagrees must land on the same screen.
  it("shows the 403 screen when the API says FORBIDDEN, whatever the token claims", async () => {
    serve({ role: "ADMIN", status: 403 });
    signedIn();
    renderAdmin();

    expect(await screen.findByText("This page is for admins only.")).toBeInTheDocument();
  });

  it("shows an admin the numbers", async () => {
    signedIn();
    renderAdmin();

    expect(await screen.findByRole("heading", { name: /Usage dashboard/ })).toBeInTheDocument();
    await loaded();
    expect(card("AI calls today").getByText("212")).toBeInTheDocument();
  });
});

describe("the cards", () => {
  beforeEach(signedIn);

  it("reads today's calls against the cap, and the range totals", async () => {
    renderAdmin();
    await loaded();

    const llm = card("AI calls today");
    expect(llm.getByText("212")).toBeInTheDocument();
    expect(llm.getByText("of 500 daily cap")).toBeInTheDocument();
    expect(llm.getByText(/42% used · resets at midnight UTC/)).toBeInTheDocument();

    const reports = card("Reports created");
    expect(reports.getByText("1,033")).toBeInTheDocument();
    expect(reports.getByText("65 failed (6.3%) in this range")).toBeInTheDocument();

    const stored = card("Reports stored now");
    expect(stored.getByText("113")).toBeInTheDocument();
    expect(stored.getByText("18 guest · 95 signed-in")).toBeInTheDocument();
  });

  it("shows the chat card without a guard line when nothing was stopped", async () => {
    renderAdmin();

    await loaded();

    const chat = card("Chat");
    expect(chat.getByText("140")).toBeInTheDocument();
    expect(chat.getByText("31 from cache · 9 declined · 14 not covered")).toBeInTheDocument();
    expect(screen.queryByText(/stopped by the number guard/)).not.toBeInTheDocument();
  });

  it("shows the guard line as soon as one answer was stopped", async () => {
    serve({
      stats: statsBody({
        chat: { answers: 140, cacheHits: 31, declined: 9, notInContext: 14, numberStops: 1 },
      }),
    });
    renderAdmin();

    expect(await screen.findByText("1 stopped by the number guard")).toBeInTheDocument();
  });
});

describe("the lists", () => {
  beforeEach(signedIn);

  it("names each failure code for an admin and counts the total", async () => {
    renderAdmin();

    expect(await screen.findByText("UNREADABLE")).toBeInTheDocument();
    expect(screen.getByText("Couldn't read text")).toBeInTheDocument();
    expect(screen.getByText("40 total")).toBeInTheDocument();
  });

  it("explains the missing photo row rather than showing a zero", async () => {
    renderAdmin();

    expect(await screen.findByText(/Photo uploads have no data in this range/)).toBeInTheDocument();
    expect(screen.getByText("22 values marked unclear after OCR in this range")).toBeInTheDocument();
  });
});

describe("the range tabs", () => {
  beforeEach(signedIn);

  it("asks for 14 days by default and puts the choice in the URL", async () => {
    renderAdmin();
    await screen.findByRole("heading", { name: /Usage dashboard/ });

    await waitFor(() => expect(statsRequests[0]).toContain("days=14"));

    await userEvent.click(screen.getByRole("tab", { name: "30 days" }));
    expect(replace).toHaveBeenCalledWith("/admin?days=30", { scroll: false });
  });

  it("reads the range back out of the URL", async () => {
    search = new URLSearchParams("days=90");
    renderAdmin();

    await waitFor(() => expect(statsRequests[0]).toContain("days=90"));
    expect(screen.getByRole("tab", { name: "90 days", selected: true })).toBeInTheDocument();
  });

  it("drops the parameter again for the default range, rather than pinning it", async () => {
    search = new URLSearchParams("days=7");
    renderAdmin();
    await screen.findByRole("heading", { name: /Usage dashboard/ });

    await userEvent.click(screen.getByRole("tab", { name: "14 days" }));
    expect(replace).toHaveBeenCalledWith("/admin", { scroll: false });
  });
});

describe("the table disclosure", () => {
  beforeEach(signedIn);

  it("is closed to begin with, counts its rows, and opens", async () => {
    renderAdmin();

    const summary = await screen.findByText("Daily numbers as a table");
    expect(screen.getByText("2 rows")).toBeInTheDocument();

    const details = summary.closest("details");
    expect(details).not.toHaveAttribute("open");

    await userEvent.click(summary);
    expect(details).toHaveAttribute("open");
  });

  it("carries every per-day field, the ones added in 2.7 included", async () => {
    renderAdmin();
    await screen.findByText("Daily numbers as a table");

    for (const column of ["Chat answers", "Guard stops", "OCR unclear", "Masking conflicts"]) {
      expect(screen.getByRole("columnheader", { name: column })).toBeInTheDocument();
    }
  });
});

describe("failure to load", () => {
  it("offers a retry rather than an empty page", async () => {
    serve({ status: 500 });
    signedIn();
    renderAdmin();

    expect(await screen.findByText("Couldn't load the numbers.")).toBeInTheDocument();

    const before = statsRequests.length;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(statsRequests.length).toBeGreaterThan(before));
  });
});

describe("privacy", () => {
  it("prints nothing that could name a report or a person", async () => {
    signedIn();
    const { container } = renderAdmin();

    // The footer is the promise; this is the check that the page keeps it.
    expect(await loaded()).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});
