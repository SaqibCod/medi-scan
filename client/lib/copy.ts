import { FEATURE_OCR } from "./env";

/**
 * Every user-facing string whose truth depends on which phase has shipped (B4).
 *
 * The rule this file exists to keep: the app never offers something the running build cannot
 * do. OCR lands in Phase 4, so until `NEXT_PUBLIC_FEATURE_OCR` is on, nothing anywhere
 * mentions photos except the notice that says they are not ready. Collecting the pairs here
 * rather than scattering `FEATURE_OCR &&` through the components means Phase 4 flips one flag
 * and a test can read every rendered string back (LLD 10, unit 9).
 *
 * Wording is from the mockups. Where a string had to change because the mockup assumes OCR,
 * the OCR-on version is the mockup's own text, so Phase 4 restores it exactly.
 */

/** Picks the wording for the build that is running. */
function ocr<T>(off: T, on: T): T {
  return FEATURE_OCR ? on : off;
}

export const copy = {
  /** What the drop zone says it will take. Also the `accept` attribute's plain-words twin. */
  dropzoneHint: ocr("PDF — up to 10 MB · photos coming soon", "PDF · PNG · JPEG — up to 10 MB"),

  dropzoneTitle: "Drop your report here, or browse",

  /** The phone drop zone's second tile. Present either way; only its behaviour changes (B5). */
  takePhotoLabel: "Take a photo",

  /** The 10 MB fact on the landing page. */
  maxUploadLabel: ocr("Max upload, as a PDF", "Max upload, as PDF or a photo"),

  /** The six landing-page steps. "Read" repeats on the processing page, so it lives here. */
  steps: {
    upload: ocr(
      "Drop a text PDF, paste the text, or pick a sample.",
      "Drop a PDF or a photo of your report, paste the text, or pick a sample.",
    ),
    read: ocr(
      "Pull the text out of your file.",
      "Pull the text out of your file, with OCR for photos and scans.",
    ),
    mask: "Hide names and personal details before anything reaches the AI.",
    extract: "Find each test, value, unit and reference range.",
    flag: "Compare every value with the range printed on your report.",
    explain: "Write a short summary in plain language.",
  },

  /** The inline notice when someone picks a photo while OCR is off (B5, LLD 5.4). */
  photoNotYet: {
    title: "Photos are coming soon.",
    body: "For now Medi-Scan reads PDFs that contain text, pasted text, and samples. Paste the text from your report instead.",
    action: "Paste text instead",
  },

  /** `415 UNSUPPORTED_FILE_TYPE`. The list has to match what the server will actually take. */
  unsupportedFileTypeBody: ocr(
    "Upload a PDF, or paste the text of your report.",
    "Upload a PDF, PNG or JPEG, or paste the text of your report.",
  ),

  /** The `UNREADABLE` failed view (LLD 6.4). The OCR-on text is the mockup's. */
  unreadableBody: ocr(
    "No usable text came out of this file. Scanned pages and photos need OCR, which is coming soon. A PDF from your lab or pasted text works best.",
    "No usable text came out, even after OCR. Try a clearer photo: flat, in good light, with the whole page in frame. A PDF from your lab works best.",
  ),
} as const;

/** Whether the browser should send a photo at all, rather than explain that it cannot. */
export const acceptsPhotos = FEATURE_OCR;

/**
 * What the file input offers.
 *
 * Narrowed with the flag so the picker does not even list photos it would then refuse. The
 * client checks in `upload-source.ts` still run: an `accept` attribute is a filter on a
 * dialog, not a guarantee about what arrives.
 */
export const FILE_ACCEPT = FEATURE_OCR ? "application/pdf,image/png,image/jpeg" : "application/pdf";

/**
 * The sentence the mockup adds after the mandated disclaimer on a results page.
 *
 * Only the tail. The mandated line itself lives in one place — `components/shell/nav.ts` —
 * and `Disclaimer` appends this to it, so no page can end up with a paraphrase of the part
 * that has to be word for word.
 */
export const RESULTS_DISCLAIMER_EXTRA =
  "Talk to your doctor about what these results mean for you.";

/**
 * The chat panel's fixed wording (LLD 10.2, 10.4).
 *
 * The helper line under the input differs between breakpoints, and that is taken from the
 * mockups rather than invented: the desktop panel has room to name both sources, the phone
 * view does not and says the shorter thing.
 */
export const CHAT_COPY = {
  title: "Ask about this report",
  notSaved: "Not saved",
  emptyPrompt: "Ask anything about the values on this report. Try one of these:",
  inputLabel: "Your question",
  placeholder: "Ask a question…",
  send: "Send question",
  stop: "Stop",
  // 7c: shown while a sign-in is running. Asking resumes on its own when it finishes, so the
  // wording promises that rather than reading like a limit the reader has hit.
  signingIn: "Signing you in…",
  stopped: "Stopped",
  openOnPhone: "Ask about this report",
  back: "Back to results",
  helperDesktop:
    "Answers use only your report and our biomarker pages. No diagnosis or treatment advice.",
  helperPhone: "Answers use only your report. No diagnosis or treatment advice.",
  declinedNote: "Medi-Scan doesn't give diagnosis or treatment advice.",
  notInContextNote: "This isn't covered by your report or our pages.",
  sourcesPrefix: "Sources:",
  sourcesReport: "your report",
} as const;

/**
 * What to show for each way chat can fail (LLD 10.4).
 *
 * Keyed on the contract's `code`, never on the server's wording — the rule the whole client
 * follows. `retry` means the question goes back in the input and an "Ask again" action is
 * offered; `blocks` means the input is disabled until a countdown ends or midnight UTC.
 */
export interface ChatErrorCopy {
  text: string;
  placeholder?: string;
  retry: boolean;
  blocks: boolean;
}

export function chatErrorCopy(code: string, countdown?: string): ChatErrorCopy {
  switch (code) {
    case "RATE_LIMITED":
      return {
        text: `Slow down a little. You've asked 30 questions this hour. Ask again in ${countdown ?? "a moment"}.`,
        placeholder: "Asking is paused for now",
        retry: false,
        blocks: true,
      };
    case "CAPACITY":
      return {
        text: "The answer stopped. Today's AI limit was reached partway through. Chat opens again at midnight UTC.",
        placeholder: "Chat opens again at midnight UTC",
        retry: false,
        blocks: true,
      };
    case "LLM_UNAVAILABLE":
      return {
        text: "The AI service didn't respond. Your question is kept. Try asking again.",
        retry: true,
        blocks: false,
      };
    case "NETWORK_ERROR":
    case "TIMEOUT":
      return {
        text: "The connection dropped. Your question is kept. Try asking again.",
        retry: true,
        blocks: false,
      };
    default:
      return {
        text: "Something went wrong with that answer. Try asking again.",
        retry: true,
        blocks: false,
      };
  }
}

/**
 * Above the results table when the text came from OCR (LLD 9.3).
 *
 * Not behind `FEATURE_OCR`: this is driven by `result.textSource`, which only says `OCR` or
 * `MIXED` on a report the server actually read with OCR. A build with the flag off will never
 * see one, and a build with it on must never hide the note.
 *
 * The body is the one thing a reader has to be told. OCR misreads digits in ways that stay
 * plausible, and the app cannot tell which ones — so it says so, and points at the paper.
 */
export const OCR_NOTE = {
  title: "Read from a photo or scan.",
  /** When only some pages were scanned, so the reader knows which part to check hardest. */
  mixedTitle: "Some pages were read from a scan.",
  body: "OCR can misread numbers. Check each value against your report. Values we weren't sure about are marked unclear.",
} as const;

/** Under the results table. The one thing a reader most needs to know about a range. */
export const RANGE_NOTE =
  "Ranges come from your report. Labs use different ranges, so always compare with the one printed on yours.";

export interface FailureCopy {
  eyebrow: string;
  headline: string;
  body: string;
  /**
   * One line for a row in a list (7c LLD 4).
   *
   * Separate from `eyebrow`, which names the category ("Couldn't read this file") where a row
   * has to say what happened to this report ("Couldn't read text from this file"). A row is
   * read in passing, beside five others, so it gets a sentence rather than a label.
   */
  short: string;
}

/**
 * The failed-report views, keyed on `error.code` (LLD 6.4).
 *
 * Switching on the code and never on the server's `error.message` is the root rule: the
 * message is written for a log and may be reworded at any time.
 */
const FAILURES: Record<string, FailureCopy> = {
  UNREADABLE: {
    eyebrow: "Couldn't read this file",
    headline: "We couldn't read text from this file.",
    body: copy.unreadableBody,
    short: "Couldn't read text from this file",
  },
  DOCUMENT_TOO_LONG: {
    eyebrow: "Document too long",
    headline: "This document is too long to read.",
    body: "Try uploading only the pages with your results, or paste just that part of the text.",
    short: "This document is too long to read",
  },
  NO_RESULTS_FOUND: {
    eyebrow: "No results found",
    headline: "We didn't find lab results in this document.",
    body: "Medi-Scan reads lab reports: test names, values and reference ranges. A letter or a discharge summary has nothing for it to work with.",
    short: "No lab results found in this document",
  },
  EXTRACTION_FAILED: {
    eyebrow: "Something went wrong",
    headline: "Something went wrong reading the results.",
    body: "This one is on us, not on your report. Try again, or try a different export of the same report.",
    short: "Something went wrong reading the results",
  },
  CAPACITY: {
    eyebrow: "Daily limit reached",
    headline: "The demo has hit today's limit.",
    body: "Medi-Scan runs on a free AI quota that resets at midnight UTC. Reports you already have still open.",
    short: "Today's AI limit was reached",
  },
  LLM_UNAVAILABLE: {
    eyebrow: "AI service unavailable",
    headline: "The AI service is unavailable right now.",
    body: "This is the provider's side, not your report. Try again in a few minutes.",
    short: "The AI service was unavailable",
  },
  INTERRUPTED: {
    eyebrow: "Processing interrupted",
    headline: "Processing was interrupted.",
    body: "The server restarted while your report was being read. Nothing was saved, so upload it again.",
    short: "Processing was interrupted",
  },
};

const UNKNOWN_FAILURE: FailureCopy = {
  eyebrow: "Something went wrong",
  headline: "We couldn't finish reading this report.",
  body: "Try uploading it again, or try a sample report to see how it should go.",
  short: "We couldn't finish reading this report",
};

/** A failure code the contract adds later still gets a view (contract 9.2). */
export function failureCopy(code: string | null | undefined): FailureCopy {
  return (code && FAILURES[code]) || UNKNOWN_FAILURE;
}

/**
 * Sign-in, sign-out and account copy (7c), from `system-screens--07` and the account mockups.
 *
 * The counts are written out rather than templated in the components because every one of them
 * has a singular case, and "1 reports moved to your account" is the kind of thing that makes a
 * person trust the rest of the page less.
 */
export const AUTH_COPY = {
  /** First ever sign-in. The second line only appears when something was actually claimed. */
  welcomeTitle: (name: string) => `Welcome to Medi-Scan, ${name}.`,
  welcomeClaim: (n: number) =>
    n === 1
      ? "Your 1 guest report moved to your account. It is now kept for 30 days."
      : `Your ${n} guest reports moved to your account. They are now kept for 30 days.`,

  /** Every sign-in after the first. */
  signedInTitle: (name: string) => `Signed in as ${name}.`,
  signedInClaim: (n: number) =>
    n === 1
      ? "1 report from this tab moved to your account."
      : `${n} reports from this tab moved to your account.`,

  /** The refresh token was rejected: the tab was signed in a moment ago and now is not. */
  sessionEndedTitle: "You were signed out.",
  sessionEndedBody: "Your sign-in ended. Sign in again to see your saved reports.",
  sessionEndedAction: "Sign in with Google",

  /** Asked for, rather than imposed, so it says less. */
  signedOutTitle: "Signed out.",

  accountDeletedTitle: "Account deleted.",
  accountDeletedBody: "Your reports, results and sign-ins are gone from our server.",

  /** `401 GOOGLE_TOKEN_INVALID`, and anything else the exchange rejects. */
  signInFailedTitle: "Sign-in didn't work. Please try again.",
  /** `429 RATE_LIMITED`. */
  signInRateLimited: (countdown: string) =>
    `Too many sign-in attempts. Try again in ${countdown}.`,
  /** The request never reached the server. */
  signInOfflineTitle: "Sign-in didn't work.",
  signInOfflineBody: "Check your connection and try again.",

  /** The label on Google's own button, for the slot's accessible name while it loads. */
  signInLabel: "Sign in with Google",
} as const;

/**
 * My reports, Account and Trends (7c), word for word from the mockups.
 *
 * Counted strings are functions rather than templates in the components, because every one of
 * them has a singular case and "1 reports" undermines everything else on the page.
 */
export const REPORTS_COPY = {
  eyebrow: "My reports",
  headline: "Your reports.",

  /** The second headline line. The count is the "All" total. */
  userSubhead: (n: number) =>
    n === 1 ? "1 saved, kept for 30 days." : `${n} saved, each kept for 30 days.`,
  guestSubhead: (n: number) =>
    n === 1 ? "1 in this session, gone in 24 hours." : `${n} in this session, gone in 24 hours.`,
  emptySubhead: "Nothing here yet.",

  newReport: "New report",

  guestBanner:
    "These reports live only in this browser tab's session and are deleted 24 hours after it started. Sign in with Google to keep them for 30 days and follow your values over time. They move to your account automatically.",

  /** Row titles, by what the report turned out to be. */
  titleDone: "Lab report",
  titleSample: "Sample report",
  titleProcessing: "New report",
  titleFailed: "Report could not be read",
  processingLabel: "Reading your report…",

  showing: (from: number, to: number, total: number) => `Showing ${from}–${to} of ${total}`,

  footerUser:
    "Reports are deleted automatically 30 days after upload. Chats are never saved.",
  footerGuest: "Guest reports are deleted automatically 24 hours after your session started.",

  empty: {
    title: "No reports yet.",
    body: "Upload a lab report as a PDF or a photo, or paste its text. Not ready to share yours? Try one of our sample reports first.",
    upload: "Upload a report",
    sample: "Try a sample report",
  },

  trendsTeaser: {
    eyebrow: "Trends",
    /** Only shown when at least one marker appears in more than one report. */
    headline: (k: number) =>
      k === 1
        ? "1 marker appears in more than one report."
        : `${k} markers appear in more than one report.`,
    subhead: "See how they've changed.",
    reports: (n: number) => (n === 1 ? "1 report" : `${n} reports`),
  },
} as const;

/**
 * Account (`/account`), from `account-page--01` to `--06`.
 *
 * The "what we keep" rows are checked against SECURITY.md, "What an account actually is".
 * Row one deliberately differs from the mockup: see the note on it.
 */
export const ACCOUNT_COPY = {
  eyebrow: "Account",
  headline: "Your account.",
  signedInAs: (name: string) => `Signed in as ${name}.`,

  googleTag: "Google account",
  memberSince: "Member since",
  reportsSaved: "Reports saved",

  signOut: "Sign out",
  signOutNote: "Signs you out in every open tab of this browser.",

  statReports: "My reports, each kept for 30 days",
  statMarkers: "Markers you can follow on Trends",

  keepsTitle: "What Medi-Scan keeps about you",
  keeps: [
    {
      icon: "user",
      label: "Your Google name and account id",
      /**
       * Expanded from the mockup, which said only "Your Google name".
       *
       * `SECURITY.md` records that an account is Google's `sub`, a display name, a role and
       * two timestamps. The id is the thing that makes an account an account — it is what
       * links this visit to the last one — and a card headed "what we keep about you" that
       * omits the identifier is wrong in the one row that most has to be right.
       */
      body: "The name is only to show it here and in the header. The id is how we recognise you next time. We never see your Google password, your email address or your photo.",
    },
    {
      icon: "file",
      label: "Your reports and results",
      body: "Each one is deleted automatically 30 days after upload, or sooner if you delete it.",
    },
    {
      icon: "clock",
      label: "Sign-in sessions",
      body: "One per browser tab, ending after at most 30 days. Signing out ends them all.",
    },
    {
      icon: "sources",
      label: "Chat messages: never",
      body: "Questions you ask about a report stay in your browser tab and are not saved on our server.",
    },
  ],

  deleteTitle: "Delete account",
  deleteBody: (n: number) =>
    `Permanently deletes your account and everything linked to it: ${
      n === 1 ? "your 1 report" : `all ${n} of your reports`
    }, their results and summaries, and every sign-in. This can't be undone.`,
  deleteTrigger: "Delete account…",
  confirmQuestion: (n: number) =>
    n === 1
      ? "Delete your account and your 1 report for good?"
      : `Delete your account and all ${n} of your reports for good?`,
  confirmCheckbox: "I understand my reports can't be recovered and I'll be signed out everywhere.",
  confirmKeep: "Keep my account",
  confirmDelete: "Delete my account",

  /** `account-page--03` and `--06`. */
  signedOut: {
    headline: "Sign in to see",
    headlineFaint: "your account.",
    benefits: [
      "Keep reports for 30 days instead of 24 hours.",
      "Follow a value like LDL or TSH over time on Trends.",
      "Come back to your history on later visits.",
    ],
    guest: "Continue as guest",
    note: "Reports you made as a guest in this tab move to your account when you sign in.",
  },
} as const;

/** Trends (`/trends`), from `trends-page--01` to `--05`. */
export const TRENDS_COPY = {
  eyebrow: "Trends",
  headline: "Your values over time.",
  subhead: "Across every saved report.",

  listEyebrow: "In 2 or more reports",
  listNote: "A test shows up here once it appears in at least two finished reports.",
  reports: (n: number) => (n === 1 ? "1 report" : `${n} reports`),

  chart: "Chart",
  table: "Table",

  inUnit: (unit: string | null) => (unit ? `In ${unit.toUpperCase()}` : "No unit given"),
  since: (delta: string, unit: string | null, date: string) =>
    `${delta}${unit ? ` ${unit}` : ""} since ${date}`,
  latestFrom: (date: string) => `Latest from ${date}`,

  /** More than one unit for the same marker. Medi-Scan never converts between them. */
  multiUnit: (name: string, k: number) =>
    `${name} was reported in ${k} different units. Medi-Scan never converts between units, so each one gets its own chart.`,

  onePoint: (unit: string | null) =>
    unit
      ? `Only one value in ${unit} so far. A line appears once there are two.`
      : "Only one value so far. A line appears once there are two.",

  legendBand: "Reference range on your latest report",
  legendHollow: "Hollow dot: dated by upload",

  footer:
    "The shaded band is the range printed on your most recent report. Labs set their own ranges, so the table shows each report's own. Trends show what your reports say over time and are not medical advice.",

  /** `trends-page--03`: signed in, but not enough finished reports to compare. */
  notEnough: {
    title: "Nothing to compare yet.",
    body: (n: number) =>
      `A trend needs the same test in at least two finished reports. You have ${
        n === 1 ? "1 finished report" : `${n} finished reports`
      } so far. Add another one, like your next blood test, and its shared values will show up here.`,
    add: "Add a report",
    reports: "My reports",
  },

  /** `trends-page--04`. */
  signedOut: {
    headline: "Sign in to see trends.",
    body: "Guest reports disappear after 24 hours, so there's nothing to compare over time. Signed in, your reports are kept for 30 days and values like LDL or TSH line up here.",
  },

  /** A marker reached by URL that has no numeric points at all. */
  emptyMarker: "No numeric values for this test yet.",
} as const;

/**
 * The admin dashboard (`admin-dashboard--01` and `--02`, 7d LLD 3).
 *
 * <strong>Every string here describes a count.</strong> Nothing on this page names a report,
 * a user or a value, and there is no wording available for one — the response it renders
 * carries only numbers (contract 6). The footer says so to the one person who sees the page,
 * because a dashboard is exactly where someone would later think to add "just the ids".
 */
export const ADMIN_COPY = {
  eyebrow: "Admin",
  headline: "Usage dashboard.",
  headlineFaint: "Counts only, no report contents.",

  ranges: [7, 14, 30, 90] as const,
  rangeLabel: (days: number) => `${days} days`,
  refresh: "Refresh now",
  /** The one place a date is deliberately not the reader's own time zone (LLD 3). */
  updated: (seconds: number) => `updated ${seconds} s ago`,

  cards: {
    llm: {
      label: "AI calls today",
      ofCap: (cap: string) => `of ${cap} daily cap`,
      used: (percent: string, countdown: string) =>
        `${percent}% used · resets at midnight UTC, in ${countdown}`,
    },
    reports: {
      label: "Reports created",
      failed: (failed: string, percent: string) => `${failed} failed (${percent}%) in this range`,
    },
    users: {
      label: "Users",
      active: (n: string) => `${n} active in the last 7 days`,
    },
    stored: {
      label: "Reports stored now",
      split: (guest: string, user: string) => `${guest} guest · ${user} signed-in`,
    },
    rateLimited: {
      label: "Rate-limited requests",
      conflicts: (n: string) => `${n} masking conflicts in this range`,
    },
    /** D4: not in the mockup, styled like the cards that are. */
    chat: {
      label: "Chat",
      answersUnit: "answers",
      breakdown: (cacheHits: string, declined: string, notInContext: string) =>
        `${cacheHits} from cache · ${declined} declined · ${notInContext} not covered`,
      /** Shown in the warning colour, and only when it is not zero. */
      numberStops: (n: string) => `${n} stopped by the number guard`,
    },
  },

  charts: {
    llm: { title: "AI calls per day", series: "AI calls", cap: (cap: string) => `Daily cap ${cap}` },
    reports: { title: "Reports per day", finished: "Finished", failed: "Failed" },
  },

  failures: {
    title: "Failed reports by reason",
    total: (n: string) => `${n} total`,
    none: "No failed reports in this range.",
  },

  /**
   * The admin wording for a failure code, which is not the reader's wording.
   *
   * `FAILURES[code].short` explains to someone whose own report failed; these name the
   * mechanism for someone deciding whether a rise matters. "Model output invalid twice" is
   * the right level of detail here and the wrong one there.
   */
  failureReason: {
    UNREADABLE: "Couldn't read text",
    NO_RESULTS_FOUND: "No lab values found",
    EXTRACTION_FAILED: "Model output invalid twice",
    DOCUMENT_TOO_LONG: "Over the length limit",
    LLM_UNAVAILABLE: "AI provider down",
    CAPACITY: "Daily cap hit mid-job",
    INTERRUPTED: "Server restarted",
  } as Record<string, string>,

  processing: {
    title: "Average processing time",
    bySource: "by source",
    none: "No processed reports in this range.",
    sourceLabel: { PDF: "PDF", IMAGE: "Photo", TEXT: "Pasted text", SAMPLE: "Sample" } as Record<
      string,
      string
    >,
    /** Mockup note, shown only while no photo has been processed in the range. */
    noPhotos:
      "Photo uploads have no data in this range. They appear once there's at least one processed photo.",
    /** D4: the OCR safety number, on the card where photo timings are read. */
    ocrUnclear: (n: string) => `${n} values marked unclear after OCR in this range`,
  },

  table: {
    title: "Daily numbers as a table",
    rows: (n: number) => (n === 1 ? "1 row" : `${n} rows`),
    /** Named so the charts can point at it as their accessible alternative. */
    caption: "Every counter for each day in the range, newest first. All dates are UTC.",
    columns: {
      date: "Date",
      llmCalls: "AI calls",
      inputTokens: "Input tokens",
      outputTokens: "Output tokens",
      reportsCreated: "Reports",
      reportsFailed: "Failed",
      rateLimitRejections: "Rate-limited",
      maskingConflicts: "Masking conflicts",
      chatAnswers: "Chat answers",
      chatCacheHits: "Cache hits",
      chatDeclined: "Declined",
      chatNotInContext: "Not covered",
      chatNumberStops: "Guard stops",
      ocrLowConfidenceValues: "OCR unclear",
    },
  },

  footer:
    "This page shows totals only. It never shows report contents, report IDs or user names. All dates are UTC.",

  error: {
    title: "Couldn't load the numbers.",
    body: "The stats endpoint didn't answer. Nothing is wrong with the data — try again.",
    retry: "Try again",
  },

  /** D2: a guest gets the same card Account and Trends use, with admin wording. */
  signedOut: {
    headline: "Sign in to see the dashboard.",
    body: "The usage dashboard is for admins. Sign in with an admin account to open it. Everything it shows is a count — it never holds report contents.",
  },
} as const;
