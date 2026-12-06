// CSES (cses.fi) through its official JSON API, the one the official CSES CLI
// uses (github.com/csesfi/cses-cli, api/openapi.yaml).
//
// Login:   POST /api/login -> { "X-Auth-Token", authentication_url }. The user
//          opens authentication_url in their browser and logs in on cses.fi
//          itself; GET /api/login with the token then returns the user.
//          VS Code never sees the password.
// Submit:  POST /api/courses/problemset/submissions?task=<id>
//          { language: { name: "C++", option: "C++17" }, filename, content: base64 }
// Verdict: GET /api/courses/problemset/submissions/<id>?poll=true (long poll).

import * as vscode from "vscode";
import { request, sleep } from "../http";
import { csesVerdict, CsesSubmissionInfo } from "../parse";
import { Judge, JudgeContext, JudgeError, NotLoggedInError } from "./types";

const API = "https://cses.fi/api";
const COURSE = "problemset";

interface ApiError { message?: string; code?: string }

async function api(method: "GET" | "POST", path: string, token: string | null, body?: unknown, timeoutMs?: number) {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers["X-Auth-Token"] = token;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await request(null, API + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), timeoutMs,
  });
  let json: unknown = null;
  try { json = res.text ? JSON.parse(res.text) : null; } catch { /* not JSON */ }
  return { status: res.status, json };
}

async function token(ctx: JudgeContext): Promise<string> {
  const s = await ctx.store.get("cses");
  if (!s?.token) throw new NotLoggedInError("cses", "You're not logged in to CSES in VS Code yet.");
  return s.token;
}

function errorText(json: unknown, status: number): string {
  const e = (json ?? {}) as ApiError;
  return e.message ? `${e.message}${e.code ? ` (${e.code})` : ""}` : `HTTP ${status}`;
}

export const cses: Judge = {
  id: "cses",
  label: "CSES",
  canSubmit: true,

  async login(ctx) {
    const start = await api("POST", "/login", null);
    const j = start.json as { "X-Auth-Token"?: string; authentication_url?: string } | null;
    if (start.status !== 200 || !j?.["X-Auth-Token"] || !j.authentication_url) {
      throw new JudgeError(`CSES didn't start a login: ${errorText(start.json, start.status)}`);
    }
    const tok = j["X-Auth-Token"];
    const authUrl = j.authentication_url;
    await vscode.env.openExternal(vscode.Uri.parse(authUrl));

    return vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "CSES: log in on the cses.fi page that just opened in your browser, then come back here",
        cancellable: true,
      },
      async (_p, cancel) => {
        const deadline = Date.now() + 10 * 60_000;
        while (!cancel.isCancellationRequested && Date.now() < deadline) {
          const r = await api("GET", "/login", tok);
          if (r.status === 200) {
            const user = (r.json as { username?: string } | null)?.username ?? "(unknown user)";
            await ctx.store.set("cses", { token: tok, user });
            return user;
          }
          // Before the user finishes logging in, the live server answers 401
          // "invalid_api_key" (checked Dec 2026), not the documented
          // "pending_api_key", so any 401 means "keep waiting".
          if (r.status !== 401) {
            throw new JudgeError(`CSES login failed: ${errorText(r.json, r.status)}`);
          }
          await sleep(2000);
        }
        if (cancel.isCancellationRequested) throw new vscode.CancellationError();
        throw new JudgeError(`CSES login timed out. Run "Log in" again (link: ${authUrl}).`);
      },
    );
  },

  async logout(ctx) {
    const s = await ctx.store.get("cses");
    if (s?.token) await api("POST", "/logout", s.token).catch(() => undefined);
    await ctx.store.delete("cses");
  },

  async submit(problem, code, fileName, ctx) {
    const tok = await token(ctx);
    const base = fileName.replace(/^.*[\\/]/, "") || "main.cpp";
    const filename = /\.(cpp|cc|cxx)$/i.test(base) ? base : `${base}.cpp`;
    const body = {
      language: { name: "C++", option: "C++17" },
      filename,
      content: Buffer.from(code, "utf8").toString("base64"),
    };
    ctx.log(`CSES: submitting ${filename} to task ${problem.problemId} as C++17`);
    const r = await api("POST", `/courses/${COURSE}/submissions?task=${encodeURIComponent(problem.problemId)}`, tok, body);
    if (r.status === 401) {
      await ctx.store.delete("cses");
      throw new NotLoggedInError("cses", "Your CSES login has expired.");
    }
    if (r.status !== 200) throw new JudgeError(`CSES rejected the submission: ${errorText(r.json, r.status)}`);
    const id = (r.json as CsesSubmissionInfo | null)?.id;
    if (!id) throw new JudgeError("CSES accepted the request but didn't return a submission id.");
    return { kind: "submitted", id: String(id), url: `https://cses.fi/problemset/result/${id}/` };
  },

  async poll(_problem, sub, ctx) {
    const tok = await token(ctx);
    const r = await api("GET", `/courses/${COURSE}/submissions/${sub.id}?poll=true`, tok, undefined, 90_000);
    if (r.status !== 200) throw new JudgeError(`CSES status check failed: ${errorText(r.json, r.status)}`);
    return csesVerdict(r.json as CsesSubmissionInfo);
  },
};
