// The commit hook, with real commits in a scratch repository. It holds the files of the hook and the settings of the
// frontend, but none of the code around them, so that a fault there does not show up here as well.
// It needs what the hook needs: the .NET SDK and the npm packages of both folders.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const source = join(import.meta.dirname, "..");
const withPackages = ["factory", "src/ChatApp.Client"];
let folder: string;
let repository: string;
let temporary: string;

function run(program: string, args: string[], where = repository) {
  const person = { NAME: "Someone", EMAIL: "someone@example.test" };
  const names = Object.entries(person).flatMap(([key, value]) => [
    [`GIT_AUTHOR_${key}`, value],
    [`GIT_COMMITTER_${key}`, value],
  ]);
  const settings = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const folders = { TMPDIR: temporary, TEMP: temporary, TMP: temporary };
  const env = { ...process.env, ...settings, ...folders, ...Object.fromEntries(names) };
  const { status, stdout, stderr } = spawnSync(program, args, { cwd: where, env, encoding: "utf8" });
  return { status, output: stdout + stderr };
}

function git(...args: string[]): string {
  const { status, output } = run("git", args);
  if (status !== 0) throw new Error(`git ${args[0]}: ${output}`);
  return output.trim();
}

const install = (where = repository) => run(process.execPath, [join(where, "factory", "install-hook.ts")], where);
const commit = (where = repository, ...more: string[]) => run("git", ["commit", "--message", "Change", ...more], where);

function write(files: Record<string, string>, where = repository): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(where, name)), { recursive: true });
    writeFileSync(join(where, name), text);
  }
}

/** What every test starts from. Made once and then copied, because git starts slowly on Windows. */
let template: string;

const place = (where: string) => {
  folder = where;
  repository = join(folder, "repository");
  temporary = join(folder, "temporary");
};

beforeAll(() => {
  template = mkdtempSync(join(tmpdir(), "factory-hook-template-"));
  place(template);
  mkdirSync(temporary);
  const hook = ["hooks", "install-hook.ts", "package.json", "repository.ts", "source.ts", "staged.ts", "tsconfig.json", "umbrella.ts"];
  const frontend = ["package.json", "tsconfig.json", "tsconfig.app.json", "tsconfig.node.json"];
  for (const name of [
    ...[".editorconfig", ".gitattributes", ".gitignore"],
    ...hook.map((name) => `factory/${name}`),
    ...frontend.map((name) => `src/ChatApp.Client/${name}`),
  ])
    cpSync(join(source, name), join(repository, name), { recursive: true });
  write({ "src/ChatApp.Client/src/main.ts": "export const started = true;\n" });
  git("init", "--quiet", "--initial-branch=main");
  // On Linux the pattern in .gitignore does not match the links to the packages below, since they are no folders.
  write({ ".git/info/exclude": "node_modules\n" });
  git("add", "--all");
  git("commit", "--quiet", "--message", "Start");
  const { status, output } = install();
  if (status !== 0) throw new Error(output);
});

afterAll(() => rmSync(template, { recursive: true, maxRetries: 5 }));

const link = (name: string, where = repository) => join(where, name, "node_modules");

beforeEach(() => {
  place(mkdtempSync(join(tmpdir(), "factory-hook-")));
  cpSync(template, folder, { recursive: true });
  for (const name of withPackages) symlinkSync(join(source, name, "node_modules"), link(name), "junction");
});

afterEach(() => {
  // First the links by themselves, so that nothing can follow one into the real packages.
  for (const name of withPackages) if (existsSync(link(name))) unlinkSync(link(name));
  rmSync(folder, { recursive: true, maxRetries: 5 });
});

const tidy = "namespace ChatApp;\n\npublic class Planted\n{\n    public int Number;\n}\n";
const untidy = tidy.replace("    public", "  public");

test("a badly formatted staged C# file is refused, with its name and the fix", () => {
  write({ "src/ChatApp.WebApi/Planted.cs": untidy });
  git("add", "--all");
  const { status, output } = commit();
  expect(status).not.toBe(0);
  expect(output).toMatch(/^src.ChatApp\.WebApi.Planted\.cs\(5,3\): error WHITESPACE[^]*Fix: [^]*dotnet format src\/ChatApp\.sln[^]*git add/m);
  expect(git("log", "--oneline").split("\n")).toHaveLength(1);
  expect(readdirSync(temporary).filter((name) => name.startsWith("factory-staged-"))).toEqual([]);
});

test("the staged content counts, whatever the file holds now", () => {
  write({ "src/Planted.cs": untidy, "src/ChatApp.Client/src/planted.ts": "export const  a = 1;\n" });
  git("add", "--all");
  write({ "src/Planted.cs": tidy, "src/ChatApp.Client/src/planted.ts": "export const a = 1;\n" });
  const refused = commit();
  expect(refused.output).toContain("Planted.cs(5,3)");
  expect(refused.output).toContain("[warn] src/planted.ts");
  expect(refused.status).not.toBe(0);

  git("add", "--all");
  write({ "src/Planted.cs": untidy, "src/ChatApp.Client/src/planted.ts": "export const  a: string = 1;\n" });
  expect(commit()).toMatchObject({ status: 0 });
  expect(git("show", "HEAD:src/Planted.cs")).toBe(tidy.trim());
});

test("a commit that names its files is checked on the content it takes", () => {
  write({ "src/Planted.cs": tidy });
  git("add", "--all");
  write({ "src/Planted.cs": untidy });
  expect(commit(repository, "src/Planted.cs").output).toContain("Planted.cs(5,3)");
});

test.for([
  ["factory/planted.ts", "types-factory"],
  ["src/ChatApp.Client/src/planted.ts", "types-frontend"],
])("a staged type error in %s is refused", ([file, id]) => {
  write({ [file!]: 'export const a: number = "text";\n' });
  git("add", "--all");
  const { status, output } = commit();
  expect(status).not.toBe(0);
  expect(output).toMatch(new RegExp(`FAILED: ${id}[^]*planted\\.ts\\(1,14\\): error TS2322[^]*Fix: `));
});

test("a staged file over the size limit is refused, whatever the file holds now", () => {
  write({ "src/large ä.sql": "x".repeat(30_000), "docs/a.md": "Text\n" });
  git("add", "--all");
  write({ "src/large ä.sql": "" });
  const { status, output } = commit();
  expect(status).not.toBe(0);
  expect(output).toMatch(/FAILED: file-size [^]*\nsrc\/large ä\.sql: 7,500 tokens\nFix: [^]*split[^]*git add/);
});

test("a commit that takes away what other code needs is refused", () => {
  git("rm", "--quiet", "--cached", "factory/umbrella.ts");
  expect(commit().output).toContain("FAILED: types-factory");
});

test("the hook works in a linked worktree, and without the packages it says what to run", () => {
  const linked = join(folder, "linked");
  git("worktree", "add", "--quiet", linked);
  write({ "docs/a.md": "Text\n" }, linked);
  run("git", ["add", "--all"], linked);
  const { status, output } = commit(linked);
  expect(status).not.toBe(0);
  expect(output).toContain("Fix: npm ci --prefix factory\n");
  expect(output).not.toMatch(/^ +at /m);

  symlinkSync(join(source, "factory", "node_modules"), link("factory", linked), "junction");
  const checked = commit(linked);
  unlinkSync(link("factory", linked));
  expect(checked).toMatchObject({ status: 0 });
});

test("a frontend change without the frontend's packages says what to run", () => {
  unlinkSync(link("src/ChatApp.Client"));
  write({ "src/ChatApp.Client/src/planted.ts": "export const a = 1;\n" });
  git("add", "--all");
  const { status, output } = commit();
  expect(status).not.toBe(0);
  expect(output).toContain("Fix: npm ci --prefix src/ChatApp.Client\n");
});

test("the installation needs no write when the hook is already on", () => {
  // Git cannot write its configuration past this file, as in the sandbox of the agent.
  write({ ".git/config.lock": "" });
  expect(install()).toMatchObject({ status: 0 });
});

test("the installation leaves another hook folder alone, and says how to replace it", () => {
  git("config", "core.hooksPath", "mine");
  const { status, output } = install();
  expect(status).toBe(1);
  expect(output).toMatch(/"mine"[^]*Fix: [^]*git config core\.hooksPath factory\/hooks/);
  expect(git("config", "--get", "core.hooksPath")).toBe("mine");
});

test("the installation passes over a copy that is no repository", () => {
  rmSync(join(repository, ".git"), { recursive: true, maxRetries: 5 });
  const { status, output } = install();
  expect(status).toBe(0);
  expect(output).toContain("not switched on");
});
