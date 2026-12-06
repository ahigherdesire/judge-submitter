import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  atcLatestSubmissionId, atcSubmissionVerdict, atcSubmitForm, atcUserScreenName, attrs, cbLoggedInUser,
  cbSubmissionVerdict, cbSubmitForm, cppStandard, csesVerdict, firstAlert, hasTurnstile, hiddenInputs,
  codebreakerBannedWord, isChallengePage, pickCppOption, selectOptions,
} from "../src/parse";
import { cleanCookieValue } from "../src/http";

// Compiled tests live in out/test; fixtures stay in test/fixtures.
const fixture = (name: string) => readFileSync(join(__dirname, "..", "..", "test", "fixtures", name), "utf8");

// ------------------------------------------------------------ generic HTML

test("attrs: quoting styles and entities", () => {
  assert.deepEqual(attrs(`<input type="hidden" name='csrf_token' value=ab&#43;c disabled>`),
    { type: "hidden", name: "csrf_token", value: "ab+c", disabled: "" });
});

test("hiddenInputs / selectOptions", () => {
  const html = `<input type="hidden" name="a" value="1"><input type="text" name="b" value="2">
    <select name="x"><option value="1" selected>One</option><option value="2">Two &amp; more</option></select>`;
  assert.deepEqual(hiddenInputs(html), { a: "1" });
  assert.deepEqual(selectOptions(html, "x"), [
    { value: "1", label: "One", selected: true },
    { value: "2", label: "Two & more", selected: false },
  ]);
  assert.deepEqual(selectOptions(html, "missing"), []);
});

test("cppStandard / pickCppOption prefers C++17, then newer, GCC over Clang", () => {
  assert.equal(cppStandard("C++ 17"), 17);
  assert.equal(cppStandard("C++23 (GCC 15.2.0)"), 23);
  const o = (label: string, value = label) => ({ label, value, selected: false });
  assert.equal(pickCppOption([o("Python 3"), o("C++ 17")])?.value, "C++ 17");
  assert.equal(pickCppOption([o("C++23 (GCC)"), o("C++17 (Clang)"), o("C++17 (GCC)"), o("C++20 (GCC)")])?.label, "C++17 (GCC)");
  assert.equal(pickCppOption([o("C++23 (GCC 15.2.0)"), o("C++20 (gcc 12.2)"), o("C++ 14 (gcc)")])?.label, "C++20 (gcc 12.2)");
  assert.equal(pickCppOption([o("C++ 11"), o("C++ 14")])?.label, "C++ 14");
  assert.equal(pickCppOption([o("Python 3"), o("Rust")]), null);
  assert.equal(pickCppOption([{ label: "C++ 17", value: "", selected: false }]), null);
});

test("isChallengePage / hasTurnstile on real pages", () => {
  assert.ok(isChallengePage(fixture("marisaoj-challenge.real.html")), "MarisaOJ serves a Cloudflare challenge");
  assert.ok(!isChallengePage(fixture("codebreaker-problem-loggedout.real.html")));
  assert.ok(!isChallengePage(fixture("atcoder-task-loggedout.real.html")));
  assert.ok(hasTurnstile(fixture("atcoder-login.real.html")), "AtCoder's login page has Turnstile");
  assert.ok(!hasTurnstile(fixture("atcoder-task-loggedout.real.html")));
});

test("firstAlert", () => {
  assert.equal(firstAlert(`<div class="alert alert-danger"><button class="close">×</button> Code too long </div>`), "Code too long");
  assert.equal(firstAlert("<p>nothing</p>"), null);
});

// ------------------------------------------------------------- Codebreaker

test("Codebreaker: logged-out problem page (real)", () => {
  const html = fixture("codebreaker-problem-loggedout.real.html");
  assert.equal(cbLoggedInUser(html), null);
  const f = cbSubmitForm(html);
  assert.equal(f.loggedIn, false);
  assert.equal(f.kind, "none");
});

test("Codebreaker: logged-in batch problem page (sample)", () => {
  const html = fixture("codebreaker-problem-loggedin.sample.html");
  assert.equal(cbLoggedInUser(html), "student");
  const f = cbSubmitForm(html);
  assert.equal(f.loggedIn, true);
  assert.equal(f.kind, "batch");
  assert.deepEqual(f.hidden, { csrf_token: "IjNmZTk2&x" });
  assert.deepEqual(f.languages.map((o) => o.value), ["C++ 17", "Python 3"]);
  assert.equal(pickCppOption(f.languages)?.value, "C++ 17");
});

test("Codebreaker: interactive and communication problems (samples)", () => {
  const i = cbSubmitForm(fixture("codebreaker-problem-interactive.sample.html"));
  assert.equal(i.kind, "interactive");
  assert.deepEqual(i.languages, []);
  const c = cbSubmitForm(fixture("codebreaker-problem-communication.sample.html"));
  assert.equal(c.kind, "communication");
});

test("Codebreaker: accepted submission (real page)", () => {
  const v = cbSubmissionVerdict(fixture("codebreaker-submission-ac.real.html"));
  assert.equal(v.done, true);
  assert.equal(v.accepted, true);
  assert.equal(v.summary, "Accepted (100/100)");
});

test("Codebreaker: pending, partial and compile-error submissions (samples)", () => {
  const p = cbSubmissionVerdict(fixture("codebreaker-submission-pending.sample.html"));
  assert.equal(p.done, false);
  assert.equal(p.summary, "Judging (1/2)");

  const s = cbSubmissionVerdict(fixture("codebreaker-submission-partial.sample.html"));
  assert.deepEqual(s, { done: true, accepted: false, summary: "Score 24/100 (WA)" });

  const ce = cbSubmissionVerdict(fixture("codebreaker-submission-ce.sample.html"));
  assert.equal(ce.done, true);
  assert.equal(ce.summary, "Compile Error");
  assert.match(ce.detail ?? "", /'cout' was not declared/);
});

test("Codebreaker: a 100-point submission caught mid-grading is never reported as 0/100", () => {
  for (const f of [
    "codebreaker-submission-score-not-written.sample.html", // Score row 0, subtasks done
    "codebreaker-submission-untotalled.sample.html", // tests AC, headers (0/x), Score 0
    "codebreaker-submission-na.sample.html", // N/A verdicts, grey headers
    "codebreaker-submission-refresh.sample.html", // auto-refresh tag still present
  ]) {
    const v = cbSubmissionVerdict(fixture(f));
    assert.equal(v.done, false, f);
    assert.doesNotMatch(v.summary, /\d+\/100\)?$|Score/, f);
  }
  // A subtask card with no testcase rows yet (while others have them).
  const real = fixture("codebreaker-submission-ac.real.html");
  const firstRows = real.indexOf("<tbody>", real.indexOf("submission-subtasks-container"));
  const emptied = real.slice(0, firstRows) + real.slice(firstRows).replace(/<tbody>[\s\S]*?<\/tbody>/, "<tbody></tbody>");
  assert.equal(cbSubmissionVerdict(emptied).done, false, "empty subtask card");
  // "UG" (ungraded) is a pending verdict too.
  assert.equal(cbSubmissionVerdict(real.replace(/>\s*AC\s*</, ">UG<")).done, false, "UG verdict");
});

test("Codebreaker: a page with no subtasks yet counts as judging", () => {
  assert.equal(cbSubmissionVerdict("<html><body><table><tr><th>Score</th><td>N/A</td></tr></table></body></html>").done, false);
});

test("Codebreaker: banned word check", () => {
  assert.equal(codebreakerBannedWord('system("pause");'), "system");
  assert.equal(codebreakerBannedWord("ios_base::sync_with_stdio(0);"), null);
  assert.equal(codebreakerBannedWord("int system_ok = 1; // system_"), null);
});

// ----------------------------------------------------------------- AtCoder

test("AtCoder: userScreenName on real logged-out page and sample logged-in page", () => {
  assert.equal(atcUserScreenName(fixture("atcoder-task-loggedout.real.html")), null);
  assert.equal(atcUserScreenName(fixture("atcoder-submit.sample.html")), "student");
});

test("AtCoder: submit form (sample) - csrf, per-task languages, C++17 GCC", () => {
  const f = atcSubmitForm(fixture("atcoder-submit.sample.html"), "abc300_a");
  assert.equal(f.csrf, "ab+cd/ef=");
  assert.equal(f.turnstile, false);
  assert.ok(!f.languages.some((o) => o.value === "9999"), "only abc300_a's list");
  assert.equal(pickCppOption(f.languages)?.label, "C++17 (GCC 15.2.0)");
  const b = atcSubmitForm(fixture("atcoder-submit.sample.html"), "abc300_b");
  assert.deepEqual(b.languages.map((o) => o.value), ["9999"]);
});

test("AtCoder: Turnstile inside the submit form is detected (sample)", () => {
  assert.equal(atcSubmitForm(fixture("atcoder-submit-turnstile.sample.html"), "abc300_a").turnstile, true);
});

test("AtCoder: newest submission id for the task on submissions/me (sample)", () => {
  const html = fixture("atcoder-submissions-me.sample.html");
  assert.equal(atcLatestSubmissionId(html, "abc300", "abc300_a"), 61000001);
  assert.equal(atcLatestSubmissionId(html, "abc300", "abc300_b"), 61000002);
  assert.equal(atcLatestSubmissionId(html, "abc300", "abc300_c"), null);
});

test("AtCoder: submission verdicts (samples)", () => {
  assert.deepEqual(atcSubmissionVerdict(fixture("atcoder-submission-ac.sample.html")),
    { done: true, accepted: true, summary: "Accepted", detail: undefined });
  const j = atcSubmissionVerdict(fixture("atcoder-submission-judging.sample.html"));
  assert.equal(j.done, false);
  assert.equal(j.summary, "Judging (3/12)");
  assert.equal(atcSubmissionVerdict(fixture("atcoder-submission-wa.sample.html")).summary, "Wrong Answer (score 0)");
  const ce = atcSubmissionVerdict(fixture("atcoder-submission-ce.sample.html"));
  assert.equal(ce.summary, "Compile Error (score 0)");
  assert.match(ce.detail ?? "", /'cout' was not declared/);
});

// -------------------------------------------------------------------- CSES

test("CSES: API submission objects -> verdicts", () => {
  assert.deepEqual(csesVerdict({ id: 1, pending: true, status: "PENDING" }),
    { done: false, accepted: false, summary: "Judging (pending)" });
  assert.equal(csesVerdict({ id: 1, pending: true, status: "TESTING", test_progress: { finished_tests: 3, total_tests: 14 } }).summary,
    "Judging (3/14)");
  assert.deepEqual(csesVerdict({ id: 1, pending: false, status: "READY", result: "ACCEPTED" }),
    { done: true, accepted: true, summary: "Accepted", detail: undefined });
  const wa = csesVerdict({
    id: 1, pending: false, status: "READY", result: "WRONG ANSWER",
    tests: [{ number: 1, verdict: "ACCEPTED", time: 0 }, { number: 2, verdict: "WRONG ANSWER", time: 1 }],
  });
  assert.equal(wa.summary, "Wrong Answer on test 2");
  assert.equal(wa.detail, "Test 2: wrong answer");
  const ce = csesVerdict({ id: 1, pending: false, status: "COMPILE ERROR", compiler: "input/code.cpp:1: error" });
  assert.equal(ce.summary, "Compile Error");
  assert.equal(ce.detail, "input/code.cpp:1: error");
});

// ------------------------------------------------------------------ cookies

test("cleanCookieValue accepts bare values, name=value and whole headers", () => {
  assert.equal(cleanCookieValue("  abc.def  ", "REVEL_SESSION"), "abc.def");
  assert.equal(cleanCookieValue("REVEL_SESSION=abc.def", "REVEL_SESSION"), "abc.def");
  assert.equal(cleanCookieValue("Cookie: a=1; google-login-session=xyz; b=2", "google-login-session"), "xyz");
  assert.equal(cleanCookieValue('"quoted"', "x"), "quoted");
});
