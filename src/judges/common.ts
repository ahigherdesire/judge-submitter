import * as vscode from "vscode";
import { cleanCookieValue, CookieJar } from "../http";
import type { JudgeId } from "../problem";
import type { JudgeContext } from "./types";
import { JudgeError, NotLoggedInError } from "./types";

/**
 * Ask the user to paste a session cookie they copied from their own browser.
 * Used where the judge's login can't be done from outside a browser (Google
 * sign-in on Codebreaker, Cloudflare Turnstile on AtCoder's login page).
 */
export async function promptForCookie(opts: {
  label: string;
  loginUrl: string;
  host: string;
  cookieName: string;
  why: string;
}): Promise<string> {
  const steps =
    `${opts.why}\n\n` +
    `1. Log in at ${opts.loginUrl} in your browser.\n` +
    `2. Press F12 → Application (Chrome/Edge) or Storage (Firefox) → Cookies → https://${opts.host}.\n` +
    `3. Copy the value of the "${opts.cookieName}" cookie and paste it in the next box.\n\n` +
    `It is stored only in VS Code's Secret Storage (your OS keychain). Treat it like a password: anyone with it can act as you on ${opts.label}.`;
  const choice = await vscode.window.showInformationMessage(
    `Log in to ${opts.label}`, { modal: true, detail: steps }, "Open login page", "I have the cookie");
  if (!choice) throw new vscode.CancellationError();
  if (choice === "Open login page") await vscode.env.openExternal(vscode.Uri.parse(opts.loginUrl));

  const value = await vscode.window.showInputBox({
    title: `${opts.label}: paste the ${opts.cookieName} cookie`,
    prompt: `Value of the "${opts.cookieName}" cookie for ${opts.host}`,
    password: true,
    ignoreFocusOut: true,
    validateInput: (v) => (v.trim() ? null : "Paste the cookie value"),
  });
  if (value === undefined) throw new vscode.CancellationError();
  return cleanCookieValue(value, opts.cookieName);
}

/** Cookie jar from the saved session, or NotLoggedInError. */
export async function sessionJar(judge: JudgeId, label: string, host: string, ctx: JudgeContext): Promise<CookieJar> {
  const s = await ctx.store.get(judge);
  if (!s?.cookies || !Object.keys(s.cookies).length) {
    throw new NotLoggedInError(judge, `You're not logged in to ${label} in VS Code yet.`);
  }
  return new CookieJar(host, { ...s.cookies });
}

/** Persist cookies the site refreshed during a request, keeping only `keep`. */
export async function saveJar(judge: JudgeId, jar: CookieJar, keep: string[], ctx: JudgeContext): Promise<void> {
  const s = (await ctx.store.get(judge)) ?? {};
  const cookies: Record<string, string> = {};
  for (const k of keep) if (jar.cookies[k]) cookies[k] = jar.cookies[k];
  if (!Object.keys(cookies).length) return; // never overwrite a session with nothing
  if (JSON.stringify(cookies) !== JSON.stringify(s.cookies)) await ctx.store.set(judge, { ...s, cookies });
}

/** Last resort when the judge can't take a submission from VS Code. */
export async function handToBrowser(code: string, url: string, reason: string) {
  await vscode.env.clipboard.writeText(code);
  await vscode.env.openExternal(vscode.Uri.parse(url));
  return { kind: "browser" as const, reason, url };
}

export function ensure(cond: unknown, message: string): asserts cond {
  if (!cond) throw new JudgeError(message);
}
