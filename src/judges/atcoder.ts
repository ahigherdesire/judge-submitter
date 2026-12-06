// AtCoder (atcoder.jp).
//
// Session: the REVEL_SESSION cookie from the browser. AtCoder's login form has
//          a Cloudflare Turnstile check, which we don't try to get past, so a
//          password login from VS Code isn't possible.
// Submit:  GET /contests/<c>/submit?taskScreenName=<t> for csrf_token and the
//          language list, then POST /contests/<c>/submit with
//          data.TaskScreenName, data.LanguageId, sourceCode, csrf_token.
//          Success redirects to /contests/<c>/submissions/me.
//          If the submit form itself carries a Turnstile widget, we stop and
//          hand over to the browser (code copied to the clipboard).
// Verdict: /contests/<c>/submissions/<id>, the "Status" cell (#judge-status).

import { CookieJar, request } from "../http";
import { atcLatestSubmissionId, atcSubmissionVerdict, atcSubmitForm, atcUserScreenName, firstAlert, isChallengePage, pickCppOption } from "../parse";
import { ensure, handToBrowser, promptForCookie, saveJar, sessionJar } from "./common";
import { Judge, JudgeError, NotLoggedInError } from "./types";

const BASE = "https://atcoder.jp";
const HOST = "atcoder.jp";
const COOKIE = "REVEL_SESSION";

const isLoginUrl = (url: string) => new URL(url).pathname.replace(/\/+$/, "") === "/login";

export const atcoder: Judge = {
  id: "atcoder",
  label: "AtCoder",
  canSubmit: true,

  async login(ctx) {
    const value = await promptForCookie({
      label: "AtCoder",
      loginUrl: `${BASE}/login`,
      host: HOST,
      cookieName: COOKIE,
      why: "AtCoder's login page has a Cloudflare Turnstile check that only a real browser should pass, so VS Code uses the session cookie from your browser instead of your password.",
    });
    const jar = new CookieJar(HOST, { [COOKIE]: value });
    const res = await request(jar, `${BASE}/home`);
    const user = atcUserScreenName(res.text);
    if (!user) throw new JudgeError("That cookie didn't log in to AtCoder (it may be expired or incomplete). Log in again in the browser and copy a fresh REVEL_SESSION.");
    await ctx.store.set("atcoder", { user, cookies: { [COOKIE]: jar.cookies[COOKIE] ?? value } });
    return user;
  },

  async logout(ctx) {
    await ctx.store.delete("atcoder");
  },

  async submit(problem, code, _fileName, ctx) {
    const contest = problem.contestId;
    ensure(contest, "AtCoder problem URL has no contest id.");
    const jar = await sessionJar("atcoder", "AtCoder", HOST, ctx);
    const submitUrl = `${BASE}/contests/${encodeURIComponent(contest)}/submit?taskScreenName=${encodeURIComponent(problem.problemId)}`;

    const page = await request(jar, submitUrl);
    if (isLoginUrl(page.url)) {
      await ctx.store.delete("atcoder");
      throw new NotLoggedInError("atcoder", "Your AtCoder session has expired.");
    }
    if (isChallengePage(page.text)) {
      return handToBrowser(code, submitUrl, "AtCoder showed a Cloudflare check");
    }
    ensure(page.status === 200, `AtCoder returned HTTP ${page.status} for the submit page (does contest "${contest}" exist and allow submissions?).`);
    const form = atcSubmitForm(page.text, problem.problemId);
    if (form.turnstile) {
      return handToBrowser(code, submitUrl, "AtCoder's submit form has a Cloudflare Turnstile check");
    }
    ensure(form.csrf, "Couldn't find AtCoder's csrf_token on the submit page.");
    const lang = pickCppOption(form.languages);
    ensure(lang, form.languages.length
      ? "No C++ option in AtCoder's language list."
      : "Couldn't read AtCoder's language list (is this task in the contest?).");
    ctx.log(`AtCoder: submitting ${problem.problemId} as "${lang.label}" (id ${lang.value})`);

    const res = await request(jar, `${BASE}/contests/${encodeURIComponent(contest)}/submit`, {
      method: "POST",
      form: {
        "data.TaskScreenName": problem.problemId,
        "data.LanguageId": lang.value,
        sourceCode: code,
        csrf_token: form.csrf,
      },
      headers: { Referer: submitUrl, Origin: BASE },
    });
    await saveJar("atcoder", jar, [COOKIE], ctx);
    if (isLoginUrl(res.url)) throw new NotLoggedInError("atcoder", "AtCoder logged you out while submitting.");
    const path = new URL(res.url).pathname;
    if (!/\/submissions(\/me)?\/?$/.test(path)) {
      throw new JudgeError(`AtCoder didn't accept the submission: ${firstAlert(res.text) ?? `ended up on ${res.url} (HTTP ${res.status})`}`);
    }
    const id = atcLatestSubmissionId(res.text, contest, problem.problemId);
    if (!id) throw new JudgeError(`Submitted, but couldn't find the new submission id. Check ${BASE}/contests/${contest}/submissions/me`);
    return { kind: "submitted", id: String(id), url: `${BASE}/contests/${contest}/submissions/${id}` };
  },

  async poll(_problem, sub, ctx) {
    const jar = await sessionJar("atcoder", "AtCoder", HOST, ctx).catch(() => null);
    const res = await request(jar, sub.url);
    ensure(res.status === 200, `Couldn't read the submission page (HTTP ${res.status}).`);
    return atcSubmissionVerdict(res.text);
  },
};
