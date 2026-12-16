// The rules about the source text, on planted files in a scratch repository.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { largeFiles, switchedOffTests } from "./source.ts";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-source-"));
  execFileSync("git", ["init", "--quiet", "--template="], { cwd: root });
});
afterEach(() => rmSync(root, { recursive: true, maxRetries: 5 }));

function write(name: string, text: string): void {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), text);
}

// In two parts, so that the rule does not find these examples in this file.
const typescript = [
  ["test.on", "ly('a', () => {});"],
  ["describe.sk", "ip('a', () => {});"],
  ["test\n  .concurrent\n  .sk", "ip('a', () => {});"],
  ["it.sk", "ipIf(true)('a', () => {});"],
  ["it.to", "do('a');"],
  ["test.fa", "ils('a', () => {});"],
  ["test('a', { sk", "ip: true }, () => {});"],
  ["test('a', ({ skip }) => sk", "ip());"],
];
const csharp = [
  ["[Fact(Sk", 'ip = "Later")]'],
  ["[Theory(DisplayName = \"a\", Sk", 'ip="Later")]'],
  ["[Theory]\n[InlineData(1, Sk", 'ip = "Later")]'],
  ["[Fact(Sk", 'ipUnless = nameof(A))]'],
  ["[Fact(Exp", "licit = true)]"],
  ["[Fact]\npublic void A() => Assert.Sk", 'ip("Later");'],
];

test.for([
  ...typescript.map((parts) => ["src/a.test.tsx", parts.join("")]),
  ...csharp.map((parts) => ["src/App.Tests/ATests.cs", parts.join("")]),
])("a test that does not run is found in %s: %s", ([name, text]) => {
  write(name!, `\n${text}\n`);
  const [finding, ...others] = switchedOffTests(root);
  expect(others).toEqual([]);
  expect(finding!.output).toMatch(new RegExp(`^${name!.replaceAll(".", "\\.")}:[234]: \\S`, "m"));
  expect(finding!.fix).toContain("factory/source.ts");
});

test("code that only uses the same words is no test that does not run", () => {
  write("src/paging.ts", ["list.sk", "ip(5); options = { on", "ly: true };\n"].join(""));
  write("src/a.test.ts", "test('only these skip nothing', () => expect(skipped).toBe(0));\n");
  write("src/Search.cs", "var options = new SearchOptions { Skip = 5 };\n");
  write("src/ATests.cs", "[Fact]\npublic void Skips() => Assert.True(Skip == 5);\n");
  expect(switchedOffTests(root)).toEqual([]);
});

test("a test on the list of exceptions may stay off, and an exception that no test needs is reported", () => {
  write("src/a.test.ts", `  ${typescript[0]!.join("")}\n`);
  const exceptions = { [`src/a.test.ts: ${typescript[0]!.join("")}`]: "A reason" };
  expect(switchedOffTests(root, exceptions)).toEqual([]);
  rmSync(join(root, "src/a.test.ts"));
  expect(switchedOffTests(root, exceptions)).toMatchObject([{ output: expect.stringContaining("src/a.test.ts") }]);
});

test("a source file over 5,000 tokens fails, with its name and size, and one of 5,000 does not", () => {
  write("src/Large.cs", "x".repeat(20_001));
  write("src/limit.ts", "x".repeat(20_000));
  const [finding, ...others] = largeFiles(root);
  expect(others).toEqual([]);
  expect(finding!.output).toMatch(/^src\/Large\.cs: 5,001 tokens$/m);
  expect(finding!.output).not.toContain("limit");
  expect(finding!.fix).toContain("split");
});

test("lock files, images, libraries, documents and ignored files may be large", () => {
  const large = "x".repeat(30_000);
  write(".gitignore", "dist/\n");
  for (const name of ["package-lock.json", "images/a.png", "src/App/wwwroot/lib/b/b.js", "docs/a.md", "src/dist/a.js"])
    write(name, large);
  expect(largeFiles(root)).toEqual([]);
  write("README.md", large);
  write("src/App/wwwroot/app.js", large);
  expect(largeFiles(root)).toMatchObject([{ output: expect.stringMatching(/README\.md[^]*app\.js/) }]);
});
