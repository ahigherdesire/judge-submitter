// Working out which judge and problem a source file is for.
// Pure functions only (no `vscode` import) so they run in plain Node tests.

export type JudgeId = "codebreaker" | "cses" | "atcoder" | "marisaoj";

export interface Problem {
  judge: JudgeId;
  /** Problem id on the judge: "helloworld", "1068", "abc300_a", ... */
  problemId: string;
  /** AtCoder only: the contest the task belongs to, e.g. "abc300". */
  contestId?: string;
  /** Canonical problem page URL. */
  url: string;
}

export const JUDGE_LABELS: Record<JudgeId, string> = {
  codebreaker: "Codebreaker",
  cses: "CSES",
  atcoder: "AtCoder",
  marisaoj: "MarisaOJ",
};

export function problemUrl(p: Omit<Problem, "url">): string {
  const id = encodeURIComponent(p.problemId);
  switch (p.judge) {
    case "codebreaker": return `https://codebreaker.xyz/problem/${id}`;
    case "cses": return `https://cses.fi/problemset/task/${id}`;
    case "atcoder": return `https://atcoder.jp/contests/${encodeURIComponent(p.contestId ?? "")}/tasks/${id}`;
    case "marisaoj": return `https://marisaoj.com/problem/${id}`;
  }
}

function make(judge: JudgeId, problemId: string, contestId?: string): Problem {
  const base = contestId ? { judge, problemId, contestId } : { judge, problemId };
  return { ...base, url: problemUrl(base) };
}

/**
 * Work out the judge and problem id from a problem URL. Same URL shapes as the
 * Chrome extension's identifyProblem() in submission-finder/lib/parse.js, plus
 * a few common variants (submit pages, CSES view pages, trailing slashes).
 */
export function identifyProblem(url: string): Problem | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname.replace(/\/+$/, "");
  let m: RegExpMatchArray | null;
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

  if (host === "codebreaker.xyz" && (m = path.match(/^\/problem\/([^/]+)$/)))
    return make("codebreaker", dec(m[1]));
  if (host === "cses.fi" && (m = path.match(/^\/problemset\/(?:task|view|submit|stats)\/(\d+)$/)))
    return make("cses", m[1]);
  if (host === "atcoder.jp" && (m = path.match(/^\/contests\/([^/]+)\/tasks\/([^/]+)$/)))
    return make("atcoder", dec(m[2]), dec(m[1]));
  if (host === "atcoder.jp" && (m = path.match(/^\/contests\/([^/]+)\/submit$/)) && u.searchParams.get("taskScreenName"))
    return make("atcoder", u.searchParams.get("taskScreenName")!, dec(m[1]));
  if (host === "marisaoj.com" && (m = path.match(/^\/(?:problem|view)\/([^/]+)(?:\/\d+)?$/)))
    return make("marisaoj", dec(m[1]));
  return null;
}

/**
 * Look for a problem URL in a comment near the top of the file, e.g.
 *   // https://codebreaker.xyz/problem/helloworld
 *   /* Problem: https://cses.fi/problemset/task/1068 *\/
 * Only the first `maxLines` lines are searched, and only comment text counts
 * (a URL inside a string literal further down is ignored).
 */
export function problemFromSource(text: string, maxLines = 30): Problem | null {
  const lines = text.split(/\r?\n/).slice(0, maxLines);
  let inBlock = false;
  for (const line of lines) {
    const comments: string[] = [];
    let rest = line;
    if (inBlock) {
      const end = rest.indexOf("*/");
      if (end < 0) {
        comments.push(rest);
        rest = "";
      } else {
        comments.push(rest.slice(0, end));
        rest = rest.slice(end + 2);
        inBlock = false;
      }
    }
    while (rest) {
      const sl = rest.indexOf("//");
      const bl = rest.indexOf("/*");
      if (sl < 0 && bl < 0) break;
      // A "//" inside "https://" belongs to the URL, not a new comment, but we
      // only get here outside comments, where a bare URL would be a syntax error.
      if (sl >= 0 && (bl < 0 || sl < bl)) { comments.push(rest.slice(sl + 2)); break; }
      const end = rest.indexOf("*/", bl + 2);
      if (end < 0) { comments.push(rest.slice(bl + 2)); inBlock = true; break; }
      comments.push(rest.slice(bl + 2, end));
      rest = rest.slice(end + 2);
    }
    for (const c of comments) {
      for (const m of c.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) {
        const p = identifyProblem(m[0].replace(/[.,;]+$/, ""));
        if (p) return p;
      }
    }
  }
  return null;
}

/**
 * Guess the problem from a file name (without needing a URL). Recognised:
 *   cses_1068.cpp, cses-1068.cpp, cses1068.cpp      -> CSES task 1068
 *   abc300_a.cpp, arc150-b.cpp, agc060a.cpp, ahc030_a.cpp -> AtCoder
 *   cb_helloworld.cpp, codebreaker-helloworld.cpp   -> Codebreaker
 *   moj_123.cpp, marisa-123.cpp                     -> MarisaOJ
 * A bare name like "helloworld.cpp" or "1068.cpp" is ambiguous and returns null.
 */
export function problemFromFilename(fileName: string): Problem | null {
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");
  const name = base.toLowerCase();
  let m: RegExpMatchArray | null;
  if ((m = name.match(/^cses[_-]?(\d+)$/))) return make("cses", m[1]);
  if ((m = name.match(/^(a[brgh]c\d{3})[_-]?([a-z])$/))) return make("atcoder", `${m[1]}_${m[2]}`, m[1]);
  // Codebreaker ids are case-sensitive in URLs only by accident; keep the original case.
  if ((m = base.match(/^(?:cb|codebreaker)[_-]([A-Za-z0-9_]+)$/))) return make("codebreaker", m[1]);
  if ((m = base.match(/^(?:moj|marisa|marisaoj)[_-]([A-Za-z0-9_]+)$/))) return make("marisaoj", m[1]);
  return null;
}

/** Is this file C++? Only C++ submissions count for homework. */
export function isCppFile(fileName: string, languageId?: string): boolean {
  if (languageId === "cpp") return true;
  return /\.(cpp|cc|cxx|c\+\+|hpp)$/i.test(fileName);
}
