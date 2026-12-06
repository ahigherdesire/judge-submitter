import * as vscode from "vscode";
import { sleep } from "./http";
import { atcoder } from "./judges/atcoder";
import { codebreaker } from "./judges/codebreaker";
import { cses } from "./judges/cses";
import { marisaoj } from "./judges/marisaoj";
import { Judge, JudgeContext, JudgeError, NotLoggedInError, SubmitOutcome, Submitted } from "./judges/types";
import type { Verdict } from "./parse";
import { identifyProblem, isCppFile, JUDGE_LABELS, JudgeId, Problem, problemFromFilename, problemFromSource } from "./problem";
import { SessionStore } from "./store";

const JUDGES: Record<JudgeId, Judge> = { codebreaker, cses, atcoder, marisaoj };
const LOGIN_JUDGES: Judge[] = [codebreaker, cses, atcoder];

const RECENT_KEY = "judgeSubmitter.recentProblems";
const FILE_MAP_KEY = "judgeSubmitter.fileProblems";

let output: vscode.OutputChannel;
let submitButton: vscode.StatusBarItem;
let resultItem: vscode.StatusBarItem;
let store: SessionStore;
let ext: vscode.ExtensionContext;

export function activate(context: vscode.ExtensionContext) {
  ext = context;
  store = new SessionStore(context.secrets);
  output = vscode.window.createOutputChannel("Judge Submitter");

  submitButton = vscode.window.createStatusBarItem("judgeSubmitter.submit", vscode.StatusBarAlignment.Left, 50);
  submitButton.name = "Judge Submitter: submit";
  submitButton.text = "$(cloud-upload) Submit";
  submitButton.tooltip = "Submit this file to its online judge (Ctrl+Alt+S)";
  submitButton.command = "judgeSubmitter.submit";

  resultItem = vscode.window.createStatusBarItem("judgeSubmitter.result", vscode.StatusBarAlignment.Left, 49);
  resultItem.name = "Judge Submitter: last verdict";

  const updateButton = () => {
    const ed = vscode.window.activeTextEditor;
    if (ed && isCppFile(ed.document.fileName, ed.document.languageId)) submitButton.show();
    else submitButton.hide();
  };
  updateButton();

  context.subscriptions.push(
    output, submitButton, resultItem,
    vscode.window.onDidChangeActiveTextEditor(updateButton),
    vscode.commands.registerCommand("judgeSubmitter.submit", () => runSafely(submitCurrentFile)),
    vscode.commands.registerCommand("judgeSubmitter.login", (judge?: JudgeId) => runSafely(() => loginCommand(judge))),
    vscode.commands.registerCommand("judgeSubmitter.logout", () => runSafely(logoutCommand)),
    vscode.commands.registerCommand("judgeSubmitter.setProblem", () => runSafely(setProblemCommand)),
    vscode.commands.registerCommand("judgeSubmitter.openUrl", (url: string) => vscode.env.openExternal(vscode.Uri.parse(url))),
  );
}

export function deactivate() {}

// ------------------------------------------------------------------ helpers

function log(msg: string) {
  output.appendLine(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

function judgeContext(token?: vscode.CancellationToken): JudgeContext {
  return { store, log, isCancelled: () => !!token?.isCancellationRequested };
}

async function runSafely(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof vscode.CancellationError) return;
    const msg = (e as Error).message || String(e);
    log(`Error: ${msg}`);
    if (e instanceof NotLoggedInError) {
      const pick = await vscode.window.showWarningMessage(msg, `Log in to ${JUDGE_LABELS[e.judge]}`);
      if (pick) await vscode.commands.executeCommand("judgeSubmitter.login", e.judge);
      return;
    }
    void vscode.window.showErrorMessage(e instanceof JudgeError ? msg : `Judge Submitter: ${msg}`, "Show log")
      .then((c) => c && output.show());
  }
}

const config = () => vscode.workspace.getConfiguration("judgeSubmitter");

// --------------------------------------------------------- problem lookup

interface Resolved { problem: Problem; source: "comment" | "remembered" | "filename" | "picked" }

async function resolveProblem(doc: vscode.TextDocument): Promise<Resolved | null> {
  const fromComment = problemFromSource(doc.getText());
  if (fromComment) return { problem: fromComment, source: "comment" };

  const map = ext.workspaceState.get<Record<string, string>>(FILE_MAP_KEY, {});
  const remembered = map[doc.uri.toString()] && identifyProblem(map[doc.uri.toString()]);
  if (remembered) return { problem: remembered, source: "remembered" };

  const fromName = problemFromFilename(doc.fileName);
  if (fromName) return { problem: fromName, source: "filename" };

  const picked = await pickProblem(`Which problem is ${baseName(doc.fileName)} for?`);
  if (!picked) return null;
  await rememberForFile(doc, picked);
  return { problem: picked, source: "picked" };
}

const baseName = (p: string) => p.replace(/^.*[\\/]/, "");

/** Quick-pick of recent problem URLs; typing a URL adds it as the first choice. */
async function pickProblem(title: string): Promise<Problem | null> {
  const recent = ext.globalState.get<string[]>(RECENT_KEY, []);
  type Item = vscode.QuickPickItem & { url?: string };
  const qp = vscode.window.createQuickPick<Item>();
  qp.title = title;
  qp.placeholder = "Paste the problem URL (codebreaker.xyz, cses.fi, atcoder.jp, marisaoj.com)";
  qp.ignoreFocusOut = true;
  qp.matchOnDescription = true;
  const recentItems: Item[] = recent.map((url) => {
    const p = identifyProblem(url);
    return { label: url, description: p ? `${JUDGE_LABELS[p.judge]} · ${p.problemId}` : undefined, url };
  });
  const sep: Item = { label: "Recent", kind: vscode.QuickPickItemKind.Separator };
  const refresh = () => {
    const typed = qp.value.trim();
    const p = typed ? identifyProblem(typed) : null;
    const head: Item[] = typed
      ? [p
        ? { label: `$(link) ${p.url}`, description: `${JUDGE_LABELS[p.judge]} · ${p.problemId}`, url: p.url, alwaysShow: true }
        : { label: "$(warning) Not a recognised problem URL", detail: "Expected e.g. https://codebreaker.xyz/problem/helloworld, https://cses.fi/problemset/task/1068, https://atcoder.jp/contests/abc300/tasks/abc300_a", alwaysShow: true }]
      : [];
    qp.items = [...head, ...(recentItems.length ? [sep, ...recentItems] : [])];
  };
  refresh();
  qp.onDidChangeValue(refresh);
  const url = await new Promise<string | null>((resolve) => {
    qp.onDidAccept(() => {
      const sel = qp.selectedItems[0];
      if (sel?.url) { resolve(sel.url); qp.hide(); }
    });
    qp.onDidHide(() => resolve(null));
    qp.show();
  });
  qp.dispose();
  return url ? identifyProblem(url) : null;
}

async function rememberForFile(doc: vscode.TextDocument, problem: Problem) {
  const map = { ...ext.workspaceState.get<Record<string, string>>(FILE_MAP_KEY, {}) };
  map[doc.uri.toString()] = problem.url;
  await ext.workspaceState.update(FILE_MAP_KEY, map);
  if (config().get<boolean>("insertUrlComment", true) && !problemFromSource(doc.getText())) {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(0, 0), `// ${problem.url}\n`);
    await vscode.workspace.applyEdit(edit);
  }
}

async function addRecent(problem: Problem) {
  const recent = ext.globalState.get<string[]>(RECENT_KEY, []).filter((u) => u !== problem.url);
  await ext.globalState.update(RECENT_KEY, [problem.url, ...recent].slice(0, 20));
}

// ----------------------------------------------------------------- submit

async function submitCurrentFile() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) throw new JudgeError("Open the C++ file you want to submit first.");
  const doc = editor.document;
  if (!isCppFile(doc.fileName, doc.languageId)) {
    throw new JudgeError(`${baseName(doc.fileName)} isn't a C++ file. Only C++ submissions count for homework, so this extension only submits C++.`);
  }
  const code = doc.getText();
  if (!code.trim()) throw new JudgeError("The file is empty.");

  let resolved = await resolveProblem(doc);
  if (!resolved) return;

  if (config().get<boolean>("confirmBeforeSubmit", true)) {
    for (;;) {
      const { problem, source } = resolved;
      const j = JUDGES[problem.judge];
      const how = { comment: "URL comment in the file", remembered: "remembered for this file", filename: "file name", picked: "you picked it" }[source];
      const action = j.canSubmit ? "Submit" : "Copy code & open in browser";
      const ok = await vscode.window.showInformationMessage(
        `${j.canSubmit ? "Submit" : "Hand over"} ${baseName(doc.fileName)} to ${j.label} ${problem.problemId}?`,
        { modal: true, detail: `${problem.url}\nDetected from: ${how}\nLanguage: C++17 (or the judge's closest C++)` },
        action, "Pick a different problem");
      if (!ok) return;
      if (ok === action) break;
      const other = await pickProblem(`Which problem is ${baseName(doc.fileName)} for?`);
      if (!other) return;
      if (source !== "comment") await rememberForFile(doc, other);
      resolved = { problem: other, source: "picked" };
    }
  }
  const { problem } = resolved;
  const judge = JUDGES[problem.judge];
  log(`${baseName(doc.fileName)} -> ${judge.label} ${problem.problemId} (from ${resolved.source}: ${problem.url})`);

  if (judge.canSubmit && !(await store.get(judge.id))) {
    const pick = await vscode.window.showWarningMessage(`You're not logged in to ${judge.label} in VS Code yet.`, `Log in to ${judge.label}`);
    if (!pick) return;
    await loginCommand(judge.id);
    if (!(await store.get(judge.id))) return;
  }

  await addRecent(problem);
  await submitAndWatch(judge, problem, code, doc.fileName);
}

async function submitAndWatch(judge: Judge, problem: Problem, code: string, fileName: string) {
  const title = `${judge.label} ${problem.problemId}`;
  setResult(`$(sync~spin) ${title}: submitting…`, undefined, problem.url);

  let outcome: SubmitOutcome;
  try {
    outcome = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Submitting to ${title}…` },
      () => judge.submit(problem, code, fileName, judgeContext()),
    );
  } catch (e) {
    setResult(`$(error) ${title}: not submitted`, (e as Error).message, problem.url);
    throw e;
  }

  if (outcome.kind === "browser") {
    setResult(`$(browser) ${title}: finish in browser`, outcome.reason, outcome.url);
    log(`${title}: ${outcome.reason}. Code copied; opened ${outcome.url}`);
    void vscode.window.showInformationMessage(
      `${outcome.reason}. Your code is on the clipboard and the page is open in your browser: paste it there and press Submit.`);
    return;
  }

  log(`${title}: submitted as ${outcome.url}`);
  let verdict: Verdict | null;
  try {
    verdict = await watchVerdict(judge, problem, outcome, title);
  } catch (e) {
    setResult(`$(question) ${title}: submitted, verdict unknown`, (e as Error).message, outcome.url);
    throw e;
  }
  if (!verdict) return;
  const icon = verdict.accepted ? "$(pass-filled)" : verdict.done ? "$(error)" : "$(watch)";
  setResult(`${icon} ${title}: ${verdict.summary}`, verdict.detail, outcome.url);
  if (verdict.detail) log(`${title}: ${verdict.summary}\n${verdict.detail}`);
  else log(`${title}: ${verdict.summary}`);

  const buttons = ["Open submission", ...(verdict.detail ? ["Show details"] : [])];
  const show = verdict.accepted ? vscode.window.showInformationMessage
    : verdict.done ? vscode.window.showErrorMessage : vscode.window.showWarningMessage;
  void show(`${title}: ${verdict.summary}`, ...buttons).then((b) => {
    if (b === "Open submission") void vscode.env.openExternal(vscode.Uri.parse(outcome.url));
    if (b === "Show details") output.show();
  });
}

async function watchVerdict(judge: Judge, problem: Problem, sub: Submitted, title: string): Promise<Verdict | null> {
  const timeoutMs = Math.max(10, config().get<number>("pollTimeoutSeconds", 180)) * 1000;
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `${title}: judging`, cancellable: true },
    async (progress, token) => {
      const deadline = Date.now() + timeoutMs;
      let last: Verdict | null = null;
      let failures = 0;
      while (!token.isCancellationRequested) {
        try {
          last = await judge.poll(problem, sub, judgeContext(token));
          failures = 0;
        } catch (e) {
          if (++failures >= 5) throw e;
          log(`${title}: status check failed (${(e as Error).message}), retrying`);
        }
        if (last?.done) return last;
        if (last) {
          progress.report({ message: last.summary });
          setResult(`$(sync~spin) ${title}: ${last.summary}`, undefined, sub.url);
        }
        if (Date.now() > deadline) {
          return { done: false, accepted: false, summary: `still judging after ${Math.round(timeoutMs / 1000)}s. Check the submission page.` };
        }
        await sleep(2000);
      }
      setResult(`$(watch) ${title}: stopped watching`, "The submission is still on the judge.", sub.url);
      return null;
    },
  );
}

function setResult(text: string, tooltip: string | undefined, url: string) {
  resultItem.text = text;
  resultItem.tooltip = tooltip ? `${tooltip}\n\nClick to open ${url}` : `Click to open ${url}`;
  resultItem.command = { command: "judgeSubmitter.openUrl", title: "Open", arguments: [url] };
  resultItem.show();
}

// ----------------------------------------------------------- login/logout

async function loginCommand(judgeId?: JudgeId) {
  let judge = judgeId ? JUDGES[judgeId] : undefined;
  if (!judge) {
    const items = await Promise.all(LOGIN_JUDGES.map(async (j) => {
      const s = await store.get(j.id);
      return { label: j.label, description: s ? `logged in as ${s.user ?? "?"}` : "not logged in", judge: j };
    }));
    items.push({ label: "MarisaOJ", description: "not supported (Cloudflare check): submissions open in the browser", judge: marisaoj });
    const pick = await vscode.window.showQuickPick(items, { title: "Log in to which judge?" });
    if (!pick) return;
    judge = pick.judge;
  }
  const user = await judge.login(judgeContext());
  log(`Logged in to ${judge.label} as ${user}`);
  void vscode.window.showInformationMessage(`Logged in to ${judge.label} as ${user}.`);
}

async function logoutCommand() {
  const items = (await Promise.all(LOGIN_JUDGES.map(async (j) => {
    const s = await store.get(j.id);
    return s ? { label: j.label, description: `logged in as ${s.user ?? "?"}`, judge: j } : null;
  }))).filter((x): x is NonNullable<typeof x> => !!x);
  if (!items.length) {
    void vscode.window.showInformationMessage("You're not logged in to any judge in VS Code.");
    return;
  }
  const pick = await vscode.window.showQuickPick(items, { title: "Log out of which judge?" });
  if (!pick) return;
  await pick.judge.logout(judgeContext());
  log(`Logged out of ${pick.judge.label}`);
  void vscode.window.showInformationMessage(`Logged out of ${pick.judge.label}. The saved session was deleted from VS Code.`);
}

async function setProblemCommand() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) throw new JudgeError("Open a file first.");
  const p = await pickProblem(`Problem URL for ${baseName(editor.document.fileName)}`);
  if (!p) return;
  const map = { ...ext.workspaceState.get<Record<string, string>>(FILE_MAP_KEY, {}) };
  map[editor.document.uri.toString()] = p.url;
  await ext.workspaceState.update(FILE_MAP_KEY, map);
  const existing = problemFromSource(editor.document.getText());
  if (existing && existing.url !== p.url) {
    void vscode.window.showWarningMessage(`This file's URL comment still points to ${existing.url}; the comment wins. Edit or remove it to use ${p.url}.`);
  } else if (!existing && config().get<boolean>("insertUrlComment", true)) {
    await editor.edit((e) => e.insert(new vscode.Position(0, 0), `// ${p.url}\n`));
  }
  await addRecent(p);
}
