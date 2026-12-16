// The umbrella command with planted checks: real commands, run from a folder of their own.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { umbrella, type Check } from "./umbrella.ts";

/** A repository, because the umbrella compares the work tree before and after. What a check writes into .git is no change. */
let root: string;
let output: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-umbrella-"));
  execFileSync("git", ["init", "--quiet", "--template="], { cwd: root });
  output = "";
  for (const method of ["log", "error"] as const)
    vi.spyOn(console, method).mockImplementation((text) => void (output += `${text}\n`));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, maxRetries: 5 });
});

type CommandCheck = Extract<Check, { command: unknown }>;

/** A check that runs a line of JavaScript. */
const planted = (id: string, code: string, more: Partial<CommandCheck> = {}): Check => ({
  id,
  what: `The ${id} check`,
  quick: false,
  command: ["node", "--eval", code],
  fix: `do what ${id} needs`,
  ...more,
});
const passes = (id: string, more?: Partial<CommandCheck>) => planted(id, `console.log("noise of ${id}")`, more);
const fails = (id: string, more?: Partial<CommandCheck>) =>
  planted(id, `console.log("out of ${id}"); console.error("err of ${id}"); process.exit(3)`, more);

test("two failures are both reported in one run, each with its output and its fix", async () => {
  expect(await umbrella([], [fails("first"), passes("second"), fails("third")], root)).toBe(1);
  for (const id of ["first", "third"])
    expect(output).toMatch(new RegExp(`FAILED: ${id} [^]*out of ${id}\nerr of ${id}\nFix: do what ${id} needs`));
  expect(output).toContain("2 of 3 checks failed");
});

test("a run without a failure prints one line", async () => {
  expect(await umbrella([], [passes("first"), passes("second")], root)).toBe(0);
  expect(output).toMatch(/^OK: 2 checks passed in \d+ s\.\n$/);
});

test("a check is told to print no colours", async () => {
  await umbrella([], [planted("a", `console.log("NO_COLOR=" + process.env.NO_COLOR); process.exit(1)`)], root);
  expect(output).toContain("NO_COLOR=1");
});

test("the list names every check and its tier, and runs none", async () => {
  expect(await umbrella(["--list"], [fails("slow"), fails("fast", { quick: true })], root)).toBe(0);
  expect(output).toMatch(/^slow +The slow check\nfast +\[quick\] The fast check\nEvery run also fails when a check changes the work tree\.\n$/);
});

test("only the chosen checks run", async () => {
  expect(await umbrella(["b", "c"], [fails("a"), passes("b"), passes("c")], root)).toBe(0);
  expect(output).toContain("2 checks passed");
});

test("the quick tier runs only the quick checks", async () => {
  expect(await umbrella(["--quick"], [fails("a"), passes("b", { quick: true })], root)).toBe(0);
  expect(output).toContain("1 check passed");
});

test.for<[string[], string]>([
  [["a", "wrong"], 'There is no check "wrong".'],
  [["--wrong"], "Unknown option '--wrong'"],
  [["--quick", "a"], "--quick"],
])("%j is refused before any check runs, with the ids to choose from", async ([args, reason]) => {
  expect(await umbrella(args, [fails("a"), fails("b")], root)).toBe(2);
  expect(output).toContain(reason);
  expect(output).toMatch(/Fix: [^]*a, b/);
  expect(output).not.toContain("out of");
});

test("a failed run ends with the command that repeats only what failed", async () => {
  await umbrella([], [fails("a"), passes("b"), fails("c")], root);
  expect(output).toMatch(/npm run check --prefix factory -- (a c|c a)\n$/);
});

test("a check whose npm packages are missing says how to install them, and the others still run", async () => {
  mkdirSync(join(root, "app"));
  const missing = planted("missing", "", { folder: "app", command: ["node", "node_modules/tool/cli.js"] });
  expect(await umbrella([], [missing, fails("other")], root)).toBe(1);
  expect(output).toContain("The npm packages of app are not installed.\nFix: npm ci --prefix app\n");
  expect(output).not.toContain("MODULE_NOT_FOUND");
  expect(output).toContain("FAILED: other");
});

test("a check whose program is missing says so, and the others still run", async () => {
  expect(await umbrella([], [planted("a", "", { command: ["no-such-program"] }), fails("other")], root)).toBe(1);
  expect(output).toMatch(/no-such-program could not be started[^]*Fix: install no-such-program/);
  expect(output).toContain("FAILED: other");
});

test("checks of one lane run one after another, also past a failure", async () => {
  const log = (text: string) => `require("node:fs").appendFileSync(".git/log", "${text} ")`;
  const step = (id: string) =>
    planted(id, `${log(`${id}-starts`)}; setTimeout(() => { ${log(`${id}-ends`)}; process.exit(1) }, 200)`, { lane: "x" });
  expect(await umbrella([], [step("a"), step("b")], root)).toBe(1);
  expect(readFileSync(join(root, ".git", "log"), "utf8")).toBe("a-starts a-ends b-starts b-ends ");
});

test("checks of different lanes run at the same time", async () => {
  // Each one waits until the other has started too, and gives up after 10 seconds.
  const meet = (id: string, other: string) =>
    planted(
      id,
      `const fs = require("node:fs"); fs.writeFileSync(".git/${id}", "");
       const end = Date.now() + 10_000;
       while (!fs.existsSync(".git/${other}")) if (Date.now() > end) process.exit(1);`,
    );
  expect(await umbrella([], [meet("a", "b"), meet("b", "a")], root)).toBe(0);
}, 20_000);

test("a check that is a function reports each thing it found with its own fix", async () => {
  const find = () => [
    { output: "out of a", fix: "do a" },
    { output: "out of b", fix: "do b" },
  ];
  const found: Check = { id: "found", what: "The found check", quick: false, find };
  expect(await umbrella([], [found, passes("other")], root)).toBe(1);
  expect(output).toMatch(/FAILED: found .*\nout of a\nFix: do a\n\nout of b\nFix: do b\n\n1 of 2 checks failed/);
});

test("a check that is a function and breaks fails with its message, and the others still run", async () => {
  const broken: Check = { id: "broken", what: "", quick: false, find: () => Promise.reject(new Error("no such thing")) };
  expect(await umbrella([], [broken, fails("other")], root)).toBe(1);
  expect(output).toMatch(/FAILED: broken .*\nno such thing\nFix: /);
  expect(output).toContain("FAILED: other");
});

const writes = (name: string) => planted("writer", `require("node:fs").writeFileSync("${name}", "new")`);

test("a check that writes into the work tree fails the run, which names the file and says how to find the check", async () => {
  expect(await umbrella([], [writes("planted file.txt"), passes("other")], root)).toBe(1);
  expect(output).toMatch(/FAILED: [^]*\nplanted file\.txt\nFix: [^]*npm run check --prefix factory -- /);
  expect(output).not.toContain("OK");
});

test("a file that was there before is no fault, until a check writes it again", async () => {
  writeFileSync(join(root, "mine.txt"), "new");
  expect(await umbrella([], [passes("a")], root)).toBe(0);
  expect(await umbrella([], [writes("mine.txt")], root)).toBe(1);
  expect(output).toContain("\nmine.txt\n");
});

test("a check that takes away a file fails the run", async () => {
  writeFileSync(join(root, "mine.txt"), "mine");
  expect(await umbrella([], [planted("a", `require("node:fs").unlinkSync("mine.txt")`)], root)).toBe(1);
  expect(output).toContain("\nmine.txt\n");
});

test("a check that writes only what git ignores passes", async () => {
  writeFileSync(join(root, ".gitignore"), "*.log\n");
  expect(await umbrella([], [writes("a.log")], root)).toBe(0);
});

test("a folder that is no repository is refused, with the fix", async () => {
  rmSync(join(root, ".git"), { recursive: true });
  expect(await umbrella([], [fails("a")], root)).toBe(2);
  expect(output).toMatch(/not a git repository[^]*Fix: [^]*clone/);
});
