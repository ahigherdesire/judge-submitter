// Minimal HTTP client on Node's built-in fetch with a per-judge cookie jar.
// Redirects are followed by hand so Set-Cookie headers on every hop are kept
// (sites often refresh the session cookie on the redirect after a POST).

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 judge-submitter-vscode/0.1";

export interface HttpResponse {
  status: number;
  /** Final URL after redirects. */
  url: string;
  text: string;
  headers: Headers;
}

export interface RequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  /** Form fields (sent as application/x-www-form-urlencoded) or a raw body. */
  form?: Record<string, string>;
  body?: string;
  maxRedirects?: number;
  timeoutMs?: number;
}

export class CookieJar {
  /** Cookies for one site only; we never send them anywhere else. */
  constructor(readonly host: string, public cookies: Record<string, string> = {}) {}

  header(): string {
    return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  }

  /** Apply Set-Cookie headers. A cookie set to "" or expired in the past is dropped. */
  absorb(setCookies: string[]): void {
    for (const sc of setCookies) {
      const [pair, ...attrs] = sc.split(";");
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => {
        const [k, v] = a.split("=").map((s) => s.trim());
        if (/^max-age$/i.test(k)) return Number(v) <= 0;
        if (/^expires$/i.test(k)) return Date.parse(v) < Date.now();
        return false;
      });
      if (expired || value === "") delete this.cookies[name];
      else this.cookies[name] = value;
    }
  }
}

/** Pasted cookie: accept "value", "name=value" or a whole "a=1; name=value; b=2" header. */
export function cleanCookieValue(input: string, cookieName: string): string {
  const v = input.trim().replace(/^cookie:\s*/i, "");
  for (const part of v.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === cookieName) return part.slice(eq + 1).trim();
  }
  return v.replace(/^"|"$/g, "");
}

function setCookieHeaders(h: Headers): string[] {
  const anyH = h as Headers & { getSetCookie?: () => string[] };
  if (typeof anyH.getSetCookie === "function") return anyH.getSetCookie();
  const raw = h.get("set-cookie");
  // Fallback: split on commas that start a new "name=" pair (not inside Expires dates).
  return raw ? raw.split(/,(?=\s*[^;,=\s]+=)/) : [];
}

export async function request(jar: CookieJar | null, url: string, opts: RequestOptions = {}): Promise<HttpResponse> {
  let method = opts.method ?? "GET";
  let body: string | undefined = opts.form ? new URLSearchParams(opts.form).toString() : opts.body;
  let current = url;
  const maxRedirects = opts.maxRedirects ?? 10;
  for (let hop = 0; ; hop++) {
    const u = new URL(current);
    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      ...opts.headers,
    };
    if (opts.form && body !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded";
    // Only ever send the jar's cookies to the jar's own host.
    if (jar && u.hostname === jar.host && jar.header()) headers.Cookie = jar.header();

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 30000);
    let res: Response;
    try {
      res = await fetch(current, { method, headers, body, redirect: "manual", signal: ctl.signal });
    } catch (e) {
      throw new Error(`Network error talking to ${u.hostname}: ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    if (jar && u.hostname === jar.host) jar.absorb(setCookieHeaders(res.headers));

    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      if (hop >= maxRedirects) throw new Error(`Too many redirects from ${url}`);
      current = new URL(loc, current).toString();
      if (res.status !== 307 && res.status !== 308) { method = "GET"; body = undefined; opts = { ...opts, form: undefined }; }
      await res.arrayBuffer().catch(() => undefined);
      continue;
    }
    return { status: res.status, url: current, text: await res.text(), headers: res.headers };
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
