// The ratchets, with real commits in a scratch repository that has a list on main.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { ratchet } from "./ratchet.ts";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 }); // Git starts slowly on Windows.

const list = "ratchets/faults.txt";
const known = "# Why these are here.\none\ntwo\n";
let root: string;
/** What every test starts from: a branch with no commit of its own. Made once and then copied. */
let template: string;

function git(...args: string[]): string {
  const identity = ["-c", "user.name=Someone", "-c", "user.email=someone@example.test", "-c", "core.hooksPath=/dev/null"];
  return execFileSync("git", [...identity, ...args], { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
}

function write(name: string, text: string): void {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
}

function commit(name: string, text: string): void {
  write(name, text);
  git("add", "--all");
  git("commit", "--quiet", "--message", "Change");
}

/** Makes origin/main what HEAD is now, as a fetch would. */
const publish = () => git("update-ref", "refs/remotes/origin/main", "HEAD");
const check = (...found: string[]) =>
  ratchet(root, "faults", found, "repair the fault.")
    .map(({ output, fix }) => `${output}\nFix: ${fix}`)
    .join("\n");

beforeAll(() => {
  root = template = mkdtempSync(join(tmpdir(), "factory-ratchet-template-"));
  git("init", "--quiet", "--initial-branch=main");
  commit(list, known);
  publish();
  git("switch", "--quiet", "--create", "work");
});
afterAll(() => rmSync(template, { recursive: true, maxRetries: 5 }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-ratchet-"));
  cpSync(template, root, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, maxRetries: 5 }));

test("the known faults pass", () => {
  expect(check("two", "one")).toBe("");
});

test("a new fault fails, and the fix is to repair it", () => {
  expect(check("one", "two", "three")).toMatch(/three\nFix: repair the fault\.$/);
});

test("a fault that is there once more than the list says fails", () => {
  expect(check("one", "two", "two")).toMatch(/two\nFix: repair the fault\.$/);
});

test("an entry that is already fixed fails until it is off the list", () => {
  expect(check("two")).toMatch(/one\nFix: delete .*ratchets\/faults\.txt/);
  write(list, "two\n");
  expect(check("two")).toBe("");
});

test.for(["not committed", "committed", "committed on main"])("an added entry fails: %s", (where) => {
  if (where === "committed on main") git("switch", "--quiet", "main");
  const longer = `${known}three\n`;
  if (where === "not committed") write(list, longer);
  else commit(list, longer);
  const output = check("one", "two", "three");
  expect(output).toMatch(/three\nFix: delete .*ratchets\/faults\.txt.*repair the fault\.$/);
  expect(output).not.toMatch(/^(one|two)$/m);
});

test("the merge commit of a pull request is compared with main, though no local main exists", () => {
  commit(list, `${known}three\n`);
  git("switch", "--quiet", "--detach", "origin/main");
  git("merge", "--quiet", "--no-ff", "--no-edit", "work");
  git("branch", "--quiet", "--delete", "--force", "main", "work");
  expect(check("one", "two", "three")).toMatch(/three\nFix: delete/);
});

test("a branch behind main keeps what main has since taken off, until main is merged into it", () => {
  git("switch", "--quiet", "main");
  commit(list, "one\n");
  publish();
  git("switch", "--quiet", "work");
  expect(check("one", "two")).toBe("");
  git("merge", "--quiet", "--no-edit", "origin/main");
  write(list, known);
  expect(check("one", "two")).toMatch(/two\nFix: delete/);
});

test("the change that first adds a list may fill it, but only with faults that are there", () => {
  write("ratchets/first.txt", "one\n");
  expect(ratchet(root, "first", ["one"], "")).toEqual([]);
  expect(ratchet(root, "first", [], "")).toHaveLength(1);
});

test("a deleted list fails, so that no later change can start it again", () => {
  rmSync(join(root, list));
  expect(check()).toMatch(/ratchets\/faults\.txt[^]*Fix: git restore --source [0-9a-f]+ ratchets\/faults\.txt/);
});

test("a repository without a remote is compared with its own main", () => {
  git("update-ref", "-d", "refs/remotes/origin/main");
  commit(list, `${known}three\n`);
  expect(check("one", "two", "three")).toMatch(/three\nFix: delete/);
});

test("a clone that does not know main fails, and says what to fetch", () => {
  git("update-ref", "-d", "refs/remotes/origin/main");
  git("branch", "--quiet", "--delete", "--force", "main");
  expect(check("one", "two")).toMatch(/Fix: git fetch origin main:refs\/remotes\/origin\/main/);
});

test("a clone without the history back to main fails, and says how to get it", () => {
  git("checkout", "--quiet", "--orphan", "cut");
  commit(list, `${known}three\n`);
  expect(check("one", "two", "three")).toMatch(/Fix: git fetch --unshallow/);
});
