import { strict as assert } from "node:assert";
import { test } from "node:test";
import { identifyProblem, isCppFile, problemFromFilename, problemFromSource } from "../src/problem";

test("identifyProblem: the four judges' problem URLs", () => {
  assert.deepEqual(identifyProblem("https://codebreaker.xyz/problem/helloworld"),
    { judge: "codebreaker", problemId: "helloworld", url: "https://codebreaker.xyz/problem/helloworld" });
  assert.deepEqual(identifyProblem("https://cses.fi/problemset/task/1068"),
    { judge: "cses", problemId: "1068", url: "https://cses.fi/problemset/task/1068" });
  assert.deepEqual(identifyProblem("https://atcoder.jp/contests/abc300/tasks/abc300_a"),
    { judge: "atcoder", problemId: "abc300_a", contestId: "abc300", url: "https://atcoder.jp/contests/abc300/tasks/abc300_a" });
  assert.deepEqual(identifyProblem("https://marisaoj.com/problem/123"),
    { judge: "marisaoj", problemId: "123", url: "https://marisaoj.com/problem/123" });
});

test("identifyProblem: variants normalise to the canonical URL", () => {
  assert.equal(identifyProblem("https://www.codebreaker.xyz/problem/helloworld/")?.url, "https://codebreaker.xyz/problem/helloworld");
  assert.equal(identifyProblem("https://cses.fi/problemset/view/1068/")?.url, "https://cses.fi/problemset/task/1068");
  assert.equal(identifyProblem("https://cses.fi/problemset/submit/1068/")?.problemId, "1068");
  assert.equal(identifyProblem("https://atcoder.jp/contests/abc300/submit?taskScreenName=abc300_b")?.problemId, "abc300_b");
  assert.equal(identifyProblem("https://marisaoj.com/view/123/1")?.problemId, "123");
  assert.equal(identifyProblem("  https://cses.fi/problemset/task/1068  ")?.problemId, "1068");
});

test("identifyProblem: Codebreaker ids keep their case", () => {
  assert.equal(identifyProblem("https://codebreaker.xyz/problem/ApioKitchen")?.problemId, "ApioKitchen");
});

test("identifyProblem: rejects non-problem and foreign URLs", () => {
  for (const u of [
    "https://codebreaker.xyz/problems",
    "https://codebreaker.xyz/submission/123",
    "https://cses.fi/problemset/",
    "https://cses.fi/problemset/task/abc",
    "https://atcoder.jp/contests/abc300",
    "https://codeforces.com/problemset/problem/1/A",
    "ftp://cses.fi/problemset/task/1068",
    "not a url",
  ]) assert.equal(identifyProblem(u), null, u);
});

test("problemFromSource: // comment on the first line", () => {
  const src = "// https://codebreaker.xyz/problem/helloworld\n#include <bits/stdc++.h>\nint main(){}\n";
  assert.equal(problemFromSource(src)?.problemId, "helloworld");
});

test("problemFromSource: URL after other text, block comments, CRLF", () => {
  assert.equal(problemFromSource("/*\r\n * Problem: https://cses.fi/problemset/task/1068.\r\n */\r\nint main(){}")?.problemId, "1068");
  assert.equal(problemFromSource("#include <cstdio> // from https://atcoder.jp/contests/abc300/tasks/abc300_a\n")?.contestId, "abc300");
  assert.equal(problemFromSource("/* a */ /* https://marisaoj.com/problem/42 */")?.problemId, "42");
});

test("problemFromSource: skips unrecognised URLs and takes the first problem URL", () => {
  const src = "// template from https://github.com/someone/cp\n// https://cses.fi/problemset/task/1083\n// https://cses.fi/problemset/task/1068\n";
  assert.equal(problemFromSource(src)?.problemId, "1083");
});

test("problemFromSource: ignores URLs in code (string literals) and far down the file", () => {
  assert.equal(problemFromSource('const char* s = "https://cses.fi/problemset/task/1068";\n'), null);
  const late = "\n".repeat(40) + "// https://cses.fi/problemset/task/1068\n";
  assert.equal(problemFromSource(late), null);
});

test("problemFromFilename", () => {
  assert.equal(problemFromFilename("C:\\hw\\cses_1068.cpp")?.problemId, "1068");
  assert.equal(problemFromFilename("/home/x/cses-1068.cpp")?.judge, "cses");
  assert.equal(problemFromFilename("CSES1068.cpp")?.problemId, "1068");
  assert.deepEqual(problemFromFilename("abc300_a.cpp"),
    { judge: "atcoder", problemId: "abc300_a", contestId: "abc300", url: "https://atcoder.jp/contests/abc300/tasks/abc300_a" });
  assert.equal(problemFromFilename("ARC150B.cpp")?.problemId, "arc150_b");
  assert.equal(problemFromFilename("cb_helloworld.cpp")?.url, "https://codebreaker.xyz/problem/helloworld");
  assert.equal(problemFromFilename("codebreaker-ApioKitchen.cpp")?.problemId, "ApioKitchen");
  assert.equal(problemFromFilename("moj_123.cpp")?.judge, "marisaoj");
  // Ambiguous names are left to the quick-pick.
  assert.equal(problemFromFilename("helloworld.cpp"), null);
  assert.equal(problemFromFilename("1068.cpp"), null);
  assert.equal(problemFromFilename("main.cpp"), null);
});

test("isCppFile", () => {
  assert.ok(isCppFile("a.cpp"));
  assert.ok(isCppFile("a.CC"));
  assert.ok(isCppFile("untitled", "cpp"));
  assert.ok(!isCppFile("a.py"));
  assert.ok(!isCppFile("a.c"));
});
