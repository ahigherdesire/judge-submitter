// HTML scraping helpers for the judges' pages. Regex-based on purpose (no DOM
// library) and free of `vscode` imports, so the unit tests run in plain Node.

// ------------------------------------------------------------------ generic

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** Visible text of an HTML fragment, whitespace collapsed. */
export function textOf(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  ).replace(/\s+/g, " ").trim();
}

/** Attributes of a start tag like `<input type="hidden" name=x value='y'>`. */
export function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = tag.replace(/^<\s*[\w-]+/, "").replace(/\/?>$/, "");
  for (const m of body.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

export interface FormInfo {
  attrs: Record<string, string>;
  /** Inner HTML between <form ...> and </form>. */
  html: string;
}

/** All <form> elements in a page (forms don't nest in valid HTML). */
export function forms(html: string): FormInfo[] {
  const out: FormInfo[] = [];
  const re = /<form\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const start = m.index + m[0].length;
    const end = html.slice(start).search(/<\/form\s*>/i);
    out.push({ attrs: attrs(m[0]), html: end < 0 ? html.slice(start) : html.slice(start, start + end) });
  }
  return out;
}

/** name -> value of every <input type="hidden"> in a fragment. */
export function hiddenInputs(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a.type || "").toLowerCase() === "hidden" && a.name) out[a.name] = a.value ?? "";
  }
  return out;
}

export interface SelectOption { value: string; label: string; selected: boolean }

/** Options of the first <select name="..."> in a fragment. */
export function selectOptions(html: string, name: string): SelectOption[] {
  const re = /<select\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  let body: string | null = null;
  while ((m = re.exec(html))) {
    if (attrs(m[0]).name !== name) continue;
    const start = m.index + m[0].length;
    const end = html.slice(start).search(/<\/select\s*>/i);
    body = end < 0 ? html.slice(start) : html.slice(start, start + end);
    break;
  }
  if (body == null) return [];
  return [...body.matchAll(/<option\b([^>]*)>([\s\S]*?)(?=<\/option>|<option\b|$)/gi)].map((o) => {
    const a = attrs(`<option${o[1]}>`);
    const label = textOf(o[2]);
    return { value: a.value ?? label, label, selected: "selected" in a };
  });
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** C++ standard in a language label: "C++ 17" -> 17, "C++23 (GCC 15.2.0)" -> 23. */
export function cppStandard(label: string): number | null {
  const m = label.match(/C\+\+\s*(\d{2})\b/i);
  return m ? Number(m[1]) : null;
}

/**
 * Pick the language option closest to C++17: C++17 itself, else the oldest
 * standard newer than 17, else the newest older one. GCC beats Clang on ties.
 * Returns null when there is no C++ option at all.
 */
export function pickCppOption(options: SelectOption[], preferred = 17): SelectOption | null {
  const cpp = options.filter((o) => /C\+\+/i.test(o.label) && o.value !== "");
  if (!cpp.length) return null;
  const rank = (o: SelectOption): number[] => {
    const std = cppStandard(o.label);
    const stdRank = std == null ? 1000 : std === preferred ? 0 : std > preferred ? std - preferred : 100 + (preferred - std);
    const compiler = /gcc|g\+\+/i.test(o.label) ? 0 : /clang/i.test(o.label) ? 2 : 1;
    return [stdRank, compiler];
  };
  return [...cpp].sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1];
  })[0];
}

/** A Cloudflare interstitial ("Just a moment...") rather than the real page. */
export function isChallengePage(html: string): boolean {
  if (/<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(html)) return true;
  const head = html.slice(0, 20000);
  return /challenges\.cloudflare\.com|__cf_chl_|cf_chl_opt/i.test(head) &&
    /Performing security verification|Checking your browser|Enable JavaScript and cookies/i.test(head);
}

/** Does this fragment embed a Cloudflare Turnstile widget? */
export function hasTurnstile(html: string): boolean {
  return /challenges\.cloudflare\.com\/turnstile|class=["'][^"']*\b(cf-turnstile|cf-challenge)\b|name=["']cf-turnstile-response/i.test(html);
}

// ---------------------------------------------------------------- verdicts

export interface Verdict {
  /** Grading finished. */
  done: boolean;
  /** Full marks / AC. */
  accepted: boolean;
  /** Short text for the status bar, e.g. "Accepted", "WA", "Score 37/100". */
  summary: string;
  /** Longer text (compile error, failing test, ...) when available. */
  detail?: string;
}

// ------------------------------------------------------------- Codebreaker

/** Username shown in Codebreaker's navbar ("name (role)"), or null when logged out. */
export function cbLoggedInUser(html: string): string | null {
  const m = html.match(/<a\b[^>]*class=["'][^"']*\busernameField\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
  if (m) {
    const t = textOf(m[1]);
    return t.replace(/\s*\([^)]*\)\s*$/, "") || t;
  }
  // Fallback: a profile link next to a logout link means we are logged in.
  if (/href=["']\/logout["']/i.test(html)) {
    const p = html.match(/href=["']\/profile\/([^"'/?#]+)["']/i);
    return p ? decodeURIComponent(p[1]) : "(unknown user)";
  }
  return null;
}

export interface CbSubmitForm {
  loggedIn: boolean;
  /** "batch" has a language select, "interactive" is C++ only, "communication" needs two files. */
  kind: "batch" | "interactive" | "communication" | "none";
  /** Hidden fields to send back (csrf_token, if the site ever adds one). */
  hidden: Record<string, string>;
  languages: SelectOption[];
}

/**
 * Read the submit form from a Codebreaker problem page.
 *
 * The live page renders three tabs (#submitCode, #submitInteractive,
 * #submitCommunication); the "Submit Code" link `a#submitlink` points at the
 * one that applies to this problem's type. Logged out, each tab just says
 * "You're not logged in!".
 */
export function cbSubmitForm(html: string): CbSubmitForm {
  const link = html.match(/<a\b[^>]*\bid=["']submitlink["'][^>]*>/i);
  const target = (link && attrs(link[0]).href) || "#submitCode";
  const kind: CbSubmitForm["kind"] =
    target === "#submitCommunication" ? "communication" : target === "#submitInteractive" ? "interactive" : "batch";

  // The tab's HTML: from its div up to the next submit tab (or the page end).
  const id = target.replace(/^#/, "");
  const start = html.search(new RegExp(`id=["']${escapeRe(id)}["']`, "i"));
  let tab = start >= 0 ? html.slice(start) : html;
  const next = tab.slice(1).search(/id=["']submit(Code|Interactive|Communication)["']/i);
  if (next >= 0) tab = tab.slice(0, next + 1);

  const form = forms(tab).find((f) => /name=["']?(code|codeA)["'\s>]/i.test(f.html)) ??
    forms(html).find((f) => f.attrs.id === (kind === "communication" ? "submitCommunicationForm" : "submitCodeForm"));
  const loggedIn = !!form || (cbLoggedInUser(html) != null && !/You're not logged in/i.test(tab));
  if (!form) return { loggedIn, kind: kind === "communication" ? kind : "none", hidden: {}, languages: [] };
  return { loggedIn, kind, hidden: hiddenInputs(form.html), languages: selectOptions(form.html, "language") };
}

/** First flash/alert message on a page (why a submit was rejected). Bootstrap
 * `.alert` boxes are used by both Codebreaker and AtCoder. */
export function firstAlert(html: string): string | null {
  const m = html.match(/<div\b[^>]*class=["'][^"']*\balert\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i) ??
    html.match(/<ul\b[^>]*class=["'][^"']*\bflashes\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i);
  const t = m ? textOf(m[1]).replace(/^×\s*/, "") : "";
  return t || null;
}

/** Testcase verdicts Codebreaker shows before a test is graded. */
const CB_PENDING_VERDICT = /^(:\(|N\/A|UG|WJ|-+|pending|judging|queued|compiling|grading|waiting)?$/i;

/**
 * Verdict from a Codebreaker /submission/<id> page.
 *
 * The page fills in gradually: testcases show ":(" / "N/A" / "UG" until
 * graded, unfinished subtask headers are grey (bg-secondary), and the total
 * "Score" row is written only after every test is done (it reads 0 before
 * that). Codebreaker's own template also adds a <meta http-equiv="refresh">
 * while grading. We only call it finished when none of those signs remain and
 * the Score row agrees with the subtask totals, otherwise a 100-point solution
 * caught mid-grading would be reported as 0/100.
 */
export function cbSubmissionVerdict(html: string): Verdict {
  const ce = html.match(/<h3\b[^>]*>\s*Compile Error\s*<\/h3>([\s\S]*?)(?:<\/p>|<\/pre>)/i);
  if (ce) return { done: true, accepted: false, summary: "Compile Error", detail: textOf(ce[1]) };

  const scoreCell = html.match(/<th\b[^>]*>\s*Score\s*<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/i);
  const scoreText = scoreCell ? textOf(scoreCell[1]) : "";
  const score = /^[\d.]+$/.test(scoreText) ? Number(scoreText) : null;

  const subtasks = [...html.matchAll(/Subtask\s+(\d+):\s*\(([\d.]+)\s*\/\s*([\d.]+)\)/gi)];
  const container = html.search(/id=["']submission-subtasks-container["']/i);
  const body = container >= 0 ? html.slice(container) : "";
  const badgeRe = /<span\b[^>]*class=["'][^"']*\bbadge\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
  const verdicts = [...body.matchAll(badgeRe)].map((m) => textOf(m[1]));
  // One chunk per subtask card; a card with no testcase badge yet isn't graded.
  const cards = body.split(/<div\b[^>]*class=["'][^"']*\bcard-header\b/i).slice(1);
  // (Only when the page shows testcases at all; some problems may hide them.)
  const emptyCard = verdicts.length > 0 && cards.some((c) => !new RegExp(badgeRe.source, "i").test(c));
  // Every test in a subtask passed but its score isn't filled in yet.
  const untotalled = cards.some((c) => {
    const h = c.match(/\(([\d.]+)\s*\/\s*([\d.]+)\)/);
    const vs = [...c.matchAll(new RegExp(badgeRe.source, "gi"))].map((m) => textOf(m[1]));
    return h && vs.length > 0 && vs.every((v) => v === "AC") && Number(h[1]) < Number(h[2]);
  });
  const greyCard =/<div\b[^>]*class=["'][^"']*\bcard-header\b[^"']*\bbg-secondary\b/i.test(body);
  const refreshing = /<meta\b[^>]*http-equiv=["']?refresh/i.test(html);

  const subtaskSum = subtasks.reduce((s, m) => s + Number(m[2]), 0);
  const max = subtasks.reduce((s, m) => s + Number(m[3]), 0) || 100;
  const scoreMismatch = score != null && Math.abs(score - subtaskSum) > 0.01;
  const ungraded = verdicts.filter((v) => CB_PENDING_VERDICT.test(v)).length;

  if (!subtasks.length || refreshing || greyCard || emptyCard || ungraded || untotalled || (scoreCell && score == null) || scoreMismatch) {
    return {
      done: false,
      accepted: false,
      summary: verdicts.length ? `Judging (${verdicts.length - ungraded}/${verdicts.length})` : "Judging",
    };
  }

  const got = score ?? subtaskSum;
  const accepted = got >= max;
  const firstBad = verdicts.find((v) => v && v !== "AC");
  return {
    done: true,
    accepted,
    summary: accepted ? `Accepted (${fmt(got)}/${fmt(max)})` : `Score ${fmt(got)}/${fmt(max)}${firstBad ? ` (${firstBad})` : ""}`,
  };
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** The site refuses code containing "system" (unless it's "system_"). */
export function codebreakerBannedWord(code: string): string | null {
  const squashed = code.replace(/ /g, "");
  if (squashed.includes("system") && !squashed.includes("system_")) return "system";
  return null;
}

// ----------------------------------------------------------------- AtCoder

/** AtCoder pages embed `var userScreenName = "name";` ("" when logged out). */
export function atcUserScreenName(html: string): string | null {
  const m = html.match(/var\s+userScreenName\s*=\s*"([^"]*)"/);
  return m && m[1] ? m[1] : null;
}

export interface AtcSubmitForm {
  csrf: string | null;
  languages: SelectOption[];
  /** The form carries a Cloudflare Turnstile widget we must not try to solve. */
  turnstile: boolean;
}

/**
 * Read the submit form from /contests/<c>/submit. Each task has its own
 * language list inside `#select-lang-<task>`; fall back to the first list.
 */
export function atcSubmitForm(html: string, taskScreenName: string): AtcSubmitForm {
  const form = forms(html).find((f) => /name=["']sourceCode["']/i.test(f.html) || /name=["']data\.LanguageId["']/i.test(f.html));
  const scope = form?.html ?? html;
  const csrf = (form && hiddenInputs(form.html).csrf_token) ||
    decodeEntities(html.match(/var\s+csrfToken\s*=\s*"([^"]*)"/)?.[1] ?? "") || null;
  const perTask = scope.search(new RegExp(`id=["']select-lang-${escapeRe(taskScreenName)}["']`, "i"));
  let languages = perTask >= 0 ? selectOptions(scope.slice(perTask), "data.LanguageId") : [];
  if (!languages.length) languages = selectOptions(scope, "data.LanguageId");
  return { csrf, languages, turnstile: hasTurnstile(scope) };
}

/**
 * Newest submission id for a task on /contests/<c>/submissions/me
 * (rows are newest first; each links to the task and to the submission).
 */
export function atcLatestSubmissionId(html: string, contestId: string, taskScreenName: string): number | null {
  const taskRe = new RegExp(`/contests/${escapeRe(contestId)}/tasks/${escapeRe(taskScreenName)}["'?#]`);
  const subRe = new RegExp(`/contests/${escapeRe(contestId)}/submissions/(\\d+)["'?#]`);
  for (const row of html.split(/<tr[\s>]/i).slice(1)) {
    if (!taskRe.test(row)) continue;
    const m = row.match(subRe);
    if (m) return Number(m[1]);
  }
  return null;
}

const ATC_FINAL: Record<string, string> = {
  AC: "Accepted", WA: "Wrong Answer", TLE: "Time Limit Exceeded", MLE: "Memory Limit Exceeded",
  RE: "Runtime Error", CE: "Compile Error", OLE: "Output Limit Exceeded", IE: "Internal Error",
  QLE: "Query Limit Exceeded",
};

/** Verdict from /contests/<c>/submissions/<id> (the "Status" row's label). */
export function atcSubmissionVerdict(html: string): Verdict {
  const cell = html.match(/<td\b[^>]*id=["']judge-status["'][^>]*>([\s\S]*?)<\/td>/i) ??
    html.match(/<th\b[^>]*>\s*(?:Status|結果)\s*<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/i);
  const status = cell ? textOf(cell[1]) : "";
  const code = status.match(/\b(AC|WA|TLE|MLE|RE|CE|OLE|IE|QLE)\b/)?.[1];
  if (!code) return { done: false, accepted: false, summary: status ? `Judging (${status})` : "Judging" };
  const score = html.match(/<th\b[^>]*>\s*(?:Score|得点)\s*<\/th>\s*<td\b[^>]*>([\s\S]*?)<\/td>/i);
  let detail: string | undefined;
  if (code === "CE") {
    const pre = html.match(/<h4\b[^>]*>\s*(?:Compile Error|コンパイルエラー)\s*<\/h4>\s*<pre\b[^>]*>([\s\S]*?)<\/pre>/i);
    if (pre) detail = decodeEntities(pre[1]).trim();
  }
  return {
    done: true,
    accepted: code === "AC",
    summary: ATC_FINAL[code] + (score && code !== "AC" ? ` (score ${textOf(score[1])})` : ""),
    detail,
  };
}

// -------------------------------------------------------------------- CSES

/** Shape of the parts of the CSES API submission object we use. */
export interface CsesSubmissionInfo {
  id: number;
  pending: boolean;
  status?: string;
  result?: string;
  compiler?: string;
  test_progress?: { finished_tests: number; total_tests: number };
  tests?: { number: number; verdict: string; time: number | null }[];
}

const CSES_NAMES: Record<string, string> = {
  ACCEPTED: "Accepted", "WRONG ANSWER": "Wrong Answer", "TIME LIMIT EXCEEDED": "Time Limit Exceeded",
  "RUNTIME ERROR": "Runtime Error", "COMPILE ERROR": "Compile Error", "OUTPUT LIMIT EXCEEDED": "Output Limit Exceeded",
  "MEMORY LIMIT EXCEEDED": "Memory Limit Exceeded", REJECTED: "Rejected",
};

export function csesVerdict(s: CsesSubmissionInfo): Verdict {
  if (s.pending) {
    const p = s.test_progress;
    return { done: false, accepted: false, summary: p ? `Judging (${p.finished_tests}/${p.total_tests})` : `Judging (${(s.status || "pending").toLowerCase()})` };
  }
  const raw = (s.result || s.status || "").toUpperCase().replace(/_/g, " ");
  const accepted = raw === "ACCEPTED";
  const firstBad = s.tests?.find((t) => t.verdict.toUpperCase() !== "ACCEPTED");
  let detail = s.compiler?.trim() || undefined;
  if (!detail && firstBad) detail = `Test ${firstBad.number}: ${firstBad.verdict.toLowerCase()}`;
  const name = CSES_NAMES[raw] ?? (raw ? raw.charAt(0) + raw.slice(1).toLowerCase() : "Unknown result");
  return { done: true, accepted, summary: name + (firstBad && !accepted ? ` on test ${firstBad.number}` : ""), detail };
}
