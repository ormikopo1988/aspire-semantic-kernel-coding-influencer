// The umbrella command with planted checks: real commands, run from a folder of their own.
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { umbrella, type Check } from "./umbrella.ts";

let root: string;
let output: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-umbrella-"));
  output = "";
  for (const method of ["log", "error"] as const)
    vi.spyOn(console, method).mockImplementation((text) => void (output += `${text}\n`));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, maxRetries: 5 });
});

/** A check that runs a line of JavaScript. */
const planted = (id: string, code: string, more: Partial<Check> = {}): Check => ({
  id,
  what: `The ${id} check`,
  quick: false,
  command: ["node", "--eval", code],
  fix: `do what ${id} needs`,
  ...more,
});
const passes = (id: string, more?: Partial<Check>) => planted(id, `console.log("noise of ${id}")`, more);
const fails = (id: string, more?: Partial<Check>) =>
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
  expect(output).toMatch(/^slow +The slow check\nfast +\[quick\] The fast check\n$/);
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
  const log = (text: string) => `require("node:fs").appendFileSync("log", "${text} ")`;
  const step = (id: string) =>
    planted(id, `${log(`${id}-starts`)}; setTimeout(() => { ${log(`${id}-ends`)}; process.exit(1) }, 200)`, { lane: "x" });
  expect(await umbrella([], [step("a"), step("b")], root)).toBe(1);
  expect(readFileSync(join(root, "log"), "utf8")).toBe("a-starts a-ends b-starts b-ends ");
});

test("checks of different lanes run at the same time", async () => {
  // Each one waits until the other has started too, and gives up after 10 seconds.
  const meet = (id: string, other: string) =>
    planted(
      id,
      `const fs = require("node:fs"); fs.writeFileSync("${id}", "");
       const end = Date.now() + 10_000;
       while (!fs.existsSync("${other}")) if (Date.now() > end) process.exit(1);`,
    );
  expect(await umbrella([], [meet("a", "b"), meet("b", "a")], root)).toBe(0);
}, 20_000);
