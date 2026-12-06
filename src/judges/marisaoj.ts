// MarisaOJ (marisaoj.com) sits behind a Cloudflare managed challenge: a plain
// HTTP client gets "Just a moment..." (HTTP 403) on every page, even the home
// page. Passing that check from outside a real browser would mean getting
// around Cloudflare, which this extension deliberately does not do.
//
// So MarisaOJ is "browser hand-over" only: the code is copied to the
// clipboard and the problem page opens in your browser for you to paste.

import { request } from "../http";
import { isChallengePage } from "../parse";
import { handToBrowser } from "./common";
import { Judge, JudgeError } from "./types";

export const MARISA_REASON =
  "MarisaOJ is behind a Cloudflare check, so it can't take submissions from VS Code";

export const marisaoj: Judge = {
  id: "marisaoj",
  label: "MarisaOJ",
  canSubmit: false,

  async login() {
    throw new JudgeError(`${MARISA_REASON}. There's nothing to log in to here: log in on marisaoj.com in your browser.`);
  },

  async logout(ctx) {
    await ctx.store.delete("marisaoj");
  },

  async submit(problem, code, _fileName, ctx) {
    // Re-check once in case the site ever drops the challenge; log what we saw.
    try {
      const res = await request(null, problem.url, { timeoutMs: 10000 });
      ctx.log(`MarisaOJ: HTTP ${res.status}${isChallengePage(res.text) ? " (Cloudflare challenge page)" : ""}`);
    } catch (e) {
      ctx.log(`MarisaOJ: ${(e as Error).message}`);
    }
    return handToBrowser(code, problem.url, MARISA_REASON);
  },

  async poll() {
    throw new JudgeError("MarisaOJ verdicts can't be read from VS Code.");
  },
};
