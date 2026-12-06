# Judge Submitter (VS Code)

Submit the C++ file open in the editor to an online judge and get the verdict
in VS Code without opening the judge's website.

| Judge | Submit from VS Code | How you log in | Verdict |
|---|---|---|---|
| **Codebreaker** (codebreaker.xyz) | Yes | Paste your browser's `google-login-session` cookie (Codebreaker only has Google sign-in) | Polled from the submission page |
| **CSES** (cses.fi) | Yes | Official CSES login: VS Code opens a cses.fi page, you log in there. No password goes through VS Code | Official CSES API (long-polling) |
| **AtCoder** (atcoder.jp) | Yes, unless AtCoder adds a Cloudflare check to the submit form. If it does, the extension falls back to the browser | Paste your browser's `REVEL_SESSION` cookie (the login form has a Cloudflare Turnstile check) | Polled from the submission page |
| **MarisaOJ** (marisaoj.com) | **No.** Your code is copied and the problem page opens in your browser | n/a | n/a |
| Codeforces | Not supported | | |

Only C++ files are submitted, because only C++ counts for homework. The language
is C++17. Where a judge lists several C++ options, the extension picks C++17 if
there is one, otherwise the nearest newer standard, and GCC over Clang.

## Install

From the `vscode-submitter` folder:

```powershell
code --install-extension judge-submitter.vsix
```

Or in VS Code: Extensions view → `...` menu → **Install from VSIX...** → pick `judge-submitter.vsix`.

To build it yourself (Node 20+):

```powershell
npm install
```

```powershell
npm run compile
```

```powershell
npm test
```

```powershell
npm run package
```

## Commands

Open the Command Palette (`Ctrl+Shift+P`) and type "Judge Submitter".

| Command | What it does |
|---|---|
| **Judge Submitter: Submit current file** (`Ctrl+Alt+S`, or the ☁ button in the editor title / status bar) | Works out the problem, asks you to confirm, submits, then shows the verdict |
| **Judge Submitter: Log in to a judge** | Logs in to Codebreaker, CSES or AtCoder and saves the session |
| **Judge Submitter: Log out of a judge** | Deletes the saved session for one judge |
| **Judge Submitter: Set problem URL for current file** | Pick or paste the problem URL for this file |

### How the problem is found

In this order:

1. **A URL comment near the top of the file** (first 30 lines). This is the most reliable:
   ```cpp
   // https://codebreaker.xyz/problem/helloworld
   // https://cses.fi/problemset/task/1068
   // https://atcoder.jp/contests/abc300/tasks/abc300_a
   ```
2. **A URL you picked earlier for this file**, remembered per workspace.
3. **The file name**: `cses_1068.cpp`, `cses-1068.cpp`, `abc300_a.cpp`,
   `arc150b.cpp`, `cb_helloworld.cpp`, `moj_123.cpp`. A bare `helloworld.cpp`
   or `1068.cpp` is too ambiguous, so it isn't guessed.
4. **A quick-pick** listing your recent problems. You can also paste a URL.
   After you choose, a `// <url>` comment is added to the top of the file so
   it's detected next time (turn this off with `judgeSubmitter.insertUrlComment`).

The confirmation dialog shows the judge, the problem and how it was detected.
Choose "Pick a different problem" there if the guess is wrong.

### After submitting

- The status bar shows the progress (`Judging (3/14)`) and then the verdict
  (`Accepted (100/100)`, `Wrong Answer on test 2`, `Score 24/100 (WA)`, ...).
  Click it to open the submission page.
- A notification has **Open submission** and, for compile errors, **Show details**.
- Compiler output and a log of everything the extension did are in
  **Output → Judge Submitter**.

## Logging in

Sessions live only in VS Code's **Secret Storage** (Windows Credential Manager
on Windows). They are never written to settings or files. The extension sends
each judge's cookie only to that judge's own site.

### Codebreaker

Codebreaker only has Google sign-in, so the extension uses your browser's session:

1. Run **Log in to a judge → Codebreaker** and choose **Open login page**.
2. Log in with Google in your browser.
3. Press `F12` → **Application** → **Cookies** → `https://codebreaker.xyz`.
4. Copy the **Value** of `google-login-session` and paste it into VS Code.

The extension checks the cookie, then shows "Logged in to Codebreaker as <you>".
When the cookie expires, the next submit tells you to log in again.

### CSES

1. Run **Log in to a judge → CSES**.
2. Your browser opens a "CSES CLI authorization" page on cses.fi. Log in there
   (with your normal CSES username and password, on cses.fi itself).
3. Come back to VS Code. It notices the login within a couple of seconds.

This is the same login the official CSES command-line tool uses. VS Code only
ever holds an API token, never your password.

### AtCoder

AtCoder's login page has a Cloudflare Turnstile check, so the extension uses
your browser session instead:

1. Log in at https://atcoder.jp/login in your browser.
2. Press `F12` → **Application** → **Cookies** → `https://atcoder.jp`.
3. Copy the value of `REVEL_SESSION` and paste it in **Log in to a judge → AtCoder**.

## Limits and known issues

- **MarisaOJ can't be submitted to from VS Code.** Every page, including the
  home page, answers a non-browser client with a Cloudflare "Just a moment..."
  challenge (HTTP 403). The extension doesn't try to get past that check.
  Instead, "Submit" copies your code to the clipboard and opens the problem in
  your browser. Paste it there and press Submit.
- **AtCoder:** if the submit form ever shows a Cloudflare Turnstile widget (or
  AtCoder serves a Cloudflare challenge), the extension does the same browser
  hand-over. Some tools report that AtCoder has started checking submissions
  too. AtCoder only accepts submissions to contests that allow them (running,
  or ended with practice submissions open).
- **Codebreaker:**
  - Communication problems (two source files) aren't supported; submit those on
    the website.
  - The site refuses code containing the word `system` (except `system_`). The
    extension checks for it before submitting.
  - While Codebreaker is in contest mode, problem pages are closed and
    submitting fails with a clear message.
- **CSES:** only the main problem set (`/problemset/task/<n>`) is supported,
  not courses or contests.
- **Verdict timeout:** the extension stops waiting after 180 seconds (setting:
  `judgeSubmitter.pollTimeoutSeconds`). The submission stays on the judge either
  way; click the status bar item to open it.
- The page scraping (Codebreaker, AtCoder) depends on the sites' HTML. If a
  site redesigns, the extension says it couldn't find the form or verdict
  rather than guessing.

## Settings

| Setting | Default | |
|---|---|---|
| `judgeSubmitter.confirmBeforeSubmit` | `true` | Ask before sending (shows judge, problem and how it was detected) |
| `judgeSubmitter.insertUrlComment` | `true` | Add `// <url>` to the top of a file after you pick its problem by hand |
| `judgeSubmitter.pollTimeoutSeconds` | `180` | How long to wait for a verdict |

## How each judge is driven (for maintainers)

- **Codebreaker:**
  - `GET /problem/<id>` with the `google-login-session` cookie. Read the tab
    that `a#submitlink` points at (`#submitCode` or `#submitInteractive`) and
    its form: hidden fields plus the `language` select.
  - `POST /problem/<id>` (form-encoded): `language=C++ 17`, `code=<source>`.
  - Success redirects to `/submission/<id>`. Testcases still being judged show
    `:(`. A rejection comes back as a Bootstrap `.alert`.
  - Based on [cbr-cli](https://github.com/simonfalke-01/cbr-cli),
    [Codebreaker_Solver](https://github.com/yuzu-octopus/Codebreaker_Solver)
    and the public pages.
- **CSES:**
  - Login: `POST /api/login` returns `X-Auth-Token` and `authentication_url`.
    Then poll `GET /api/login` (it returns 401 until you finish logging in).
  - Submit: `POST /api/courses/problemset/submissions?task=<n>` with
    `{language:{name:"C++",option:"C++17"}, filename, content:<base64>}`.
  - Verdict: `GET /api/courses/problemset/submissions/<id>?poll=true`.
  - API spec: [csesfi/cses-cli `api/openapi.yaml`](https://github.com/csesfi/cses-cli).
- **AtCoder:**
  - `GET /contests/<c>/submit?taskScreenName=<t>` with `REVEL_SESSION` to read
    `csrf_token` and the language list inside `#select-lang-<t>`.
  - `POST /contests/<c>/submit` (form-encoded): `data.TaskScreenName`,
    `data.LanguageId`, `sourceCode`, `csrf_token`.
  - The new id is read from `/contests/<c>/submissions/me`. The verdict is the
    `#judge-status` cell on `/contests/<c>/submissions/<id>`.
- **Tests** (`npm test`): problem-URL, comment and file-name detection, plus
  form and verdict parsing against `test/fixtures/`. Files named `*.real.html`
  are pages saved from the live sites. Files named `*.sample.html` are
  hand-built logged-in pages (marked at the top of each file), because those
  pages can only be fetched with an account.
