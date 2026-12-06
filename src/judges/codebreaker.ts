// Codebreaker (codebreaker.xyz): a Flask app with Google-only sign-in.
//
// Session:  the `google-login-session` cookie (Flask session) from the browser.
// Submit:   POST /problem/<id> as a normal form: language=<option>, code=<source>
//           (plus any hidden fields the form has). Success redirects to
//           /submission/<id>; a rejection redirects back with a flash alert.
// Verdict:  /submission/<id> lists subtasks; a testcase still being judged
//           shows ":(" as its verdict.
// Sources:  cbr-cli (github.com/simonfalke-01/cbr-cli) and Codebreaker_Solver
//           (github.com/yuzu-octopus/Codebreaker_Solver), plus the public pages.

import { CookieJar, request, sleep } from "../http";
import { cbLoggedInUser, cbSubmissionVerdict, cbSubmitForm, codebreakerBannedWord, firstAlert, pickCppOption } from "../parse";
import type { Problem } from "../problem";
import { ensure, promptForCookie, saveJar, sessionJar } from "./common";
import { Judge, JudgeContext, JudgeError, NotLoggedInError, Submitted } from "./types";

const BASE = "https://codebreaker.xyz";
const HOST = "codebreaker.xyz";
const COOKIE = "google-login-session";

export const codebreaker: Judge = {
  id: "codebreaker",
  label: "Codebreaker",
  canSubmit: true,

  async login(ctx) {
    const value = await promptForCookie({
      label: "Codebreaker",
      loginUrl: `${BASE}/login`,
      host: HOST,
      cookieName: COOKIE,
      why: "Codebreaker only offers Google sign-in, so VS Code can't log in with a password. Instead it uses the session cookie from your browser.",
    });
    const jar = new CookieJar(HOST, { [COOKIE]: value });
    const res = await request(jar, `${BASE}/problems`);
    const user = cbLoggedInUser(res.text);
    if (!user) throw new JudgeError("That cookie didn't log in to Codebreaker (it may be expired or incomplete). Log in again in the browser and copy a fresh one.");
    await ctx.store.set("codebreaker", { user, cookies: { [COOKIE]: jar.cookies[COOKIE] ?? value } });
    return user;
  },

  async logout(ctx) {
    await ctx.store.delete("codebreaker");
  },

  async submit(problem, code, _fileName, ctx) {
    const banned = codebreakerBannedWord(code);
    ensure(!banned, `Codebreaker rejects code containing the word "${banned}". Rename it (e.g. a variable called "system") and submit again.`);
    ensure(code.length <= 128000, "Codebreaker's limit is 128000 characters.");

    const jar = await sessionJar("codebreaker", "Codebreaker", HOST, ctx);
    const path = `/problem/${encodeURIComponent(problem.problemId)}`;
    const page = await request(jar, BASE + path);
    ensure(page.status !== 404 && new URL(page.url).pathname === path,
      new URL(page.url).pathname.startsWith("/contest")
        ? "Codebreaker is in contest mode, so this problem can't be opened right now."
        : `Codebreaker has no problem "${problem.problemId}" (ids are case-sensitive).`);
    const form = cbSubmitForm(page.text);
    if (!form.loggedIn) {
      await ctx.store.delete("codebreaker");
      throw new NotLoggedInError("codebreaker", "Your Codebreaker session has expired.");
    }
    ensure(form.kind !== "communication", "This is a Communication problem (two source files). Submit it on the website.");
    ensure(form.kind !== "none", "Couldn't find the submit form on the problem page. The page layout may have changed; submit on the website this time.");

    // "C++ 17" is the value both known Codebreaker clients send. Interactive
    // problems have no language list (C++ only).
    let language = "C++ 17";
    if (form.languages.length) {
      const pick = pickCppOption(form.languages);
      ensure(pick, `No C++ option in Codebreaker's language list (${form.languages.map((o) => o.label).join(", ")}).`);
      language = pick.value;
    }
    ctx.log(`Codebreaker: submitting to ${problem.problemId} as "${language}"`);

    const res = await request(jar, BASE + path, {
      method: "POST",
      form: { ...form.hidden, language, code },
      headers: { Referer: BASE + path, Origin: BASE },
    });
    await saveJar("codebreaker", jar, [COOKIE], ctx);
    const m = new URL(res.url).pathname.match(/^\/submission\/(\d+)/);
    if (!m) throw new JudgeError(`Codebreaker didn't accept the submission: ${firstAlert(res.text) ?? `ended up on ${res.url} (HTTP ${res.status})`}`);
    return { kind: "submitted", id: m[1], url: `${BASE}/submission/${m[1]}` };
  },

  async poll(_problem: Problem, sub: Submitted, ctx: JudgeContext) {
    const jar = await sessionJar("codebreaker", "Codebreaker", HOST, ctx).catch(() => null);
    const read = async () => {
      const res = await request(jar, sub.url);
      ensure(res.status === 200, `Couldn't read the submission page (HTTP ${res.status}).`);
      return cbSubmissionVerdict(res.text);
    };
    const v = await read();
    // The page fills in gradually, so before reporting anything other than
    // full marks, look again a few seconds later and only trust it if it
    // hasn't changed. Costs one extra request on non-AC results.
    if (v.done && !v.accepted && v.summary !== "Compile Error") {
      await sleep(3000);
      const again = await read();
      if (!again.done || again.summary !== v.summary) {
        ctx.log(`Codebreaker: verdict changed from "${v.summary}" to "${again.summary}", still waiting`);
        return { done: false, accepted: false, summary: "Judging" };
      }
    }
    return v;
  },
};
