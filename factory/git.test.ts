// The way of an agent's commits, with real repositories and bundles: from its work tree into a bundle, out of it on
// another runner, and to the decision about them.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { decide } from "./decide.ts";
import { bundleCommits, prepareWorkspace, readCommits } from "./git.ts";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 }); // Git starts slowly on Windows, and one test starts it often.

let folder: string;
/** The repository as the agent's runner and the publish runner each check it out. */
let agentCheckout: string;
let publishCheckout: string;
let workspace: string;
let bundle: string;
let start: string;

/** Git as an agent could run it, with every way open to it. */
function run(where: string, args: string[], input: string | Buffer = ""): string {
  const person = { NAME: "Someone", EMAIL: "someone@example.test" };
  const names = Object.entries(person).flatMap(([key, value]) => [
    [`GIT_AUTHOR_${key}`, value],
    [`GIT_COMMITTER_${key}`, value],
  ]);
  const settings = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const env = { ...settings, ...Object.fromEntries(names) };
  return execFileSync("git", args, { cwd: where, env, input, encoding: "utf8", stdio: "pipe" }).trim();
}

const agent = (...args: string[]) => run(workspace, args);

function write(where: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(where, name)), { recursive: true });
    writeFileSync(join(where, name), text);
  }
}

function commit(files: Record<string, string>, message = "Change files"): string {
  write(workspace, files);
  agent("add", "--all");
  agent("commit", "--quiet", "--message", message);
  return agent("rev-parse", "HEAD");
}

/** What every test starts from. Made once and then copied, because git starts slowly on Windows. */
let template: string;

const place = (where: string) => {
  folder = where;
  agentCheckout = join(folder, "agent-checkout");
  publishCheckout = join(folder, "publish-checkout");
  workspace = join(folder, "workspace");
  bundle = join(folder, "commits.bundle");
};

beforeAll(() => {
  template = mkdtempSync(join(tmpdir(), "factory-git-template-"));
  place(template);
  const origin = join(folder, "origin");
  mkdirSync(origin);
  run(origin, ["init", "--quiet", "--initial-branch=main"]);
  const rules = "The factory's rules, long enough for git to know them again.\n".repeat(9);
  for (const text of ["Old\n", "New\n"]) {
    write(origin, { "README.md": text, "factory/decide.ts": rules });
    run(origin, ["add", "--all"]);
    run(origin, ["commit", "--quiet", "--message", text]);
  }
  start = run(origin, ["rev-parse", "HEAD"]);
  for (const checkout of [agentCheckout, publishCheckout]) run(folder, ["clone", "--quiet", "--no-local", origin, checkout]);
  prepareWorkspace(agentCheckout, workspace);
});

afterAll(() => rmSync(template, { recursive: true, maxRetries: 5 }));

beforeEach(() => {
  place(mkdtempSync(join(tmpdir(), "factory-git-")));
  cpSync(template, folder, { recursive: true });
});

afterEach(() => rmSync(folder, { recursive: true, maxRetries: 5 }));

const handOver = () => bundleCommits(workspace, agentCheckout, bundle, ["made-up-model-key"]);

/** Writes a bundle without the factory's help, as an agent that got at the bundle file itself would. */
const forge = (...args: string[]) => {
  agent("update-ref", "refs/factory/handover", "HEAD");
  agent("bundle", "create", "--quiet", bundle, "refs/factory/handover", ...args);
};

/** What the publish job says about the bundle. */
function verdict(): string {
  const comment = decide({
    stage: "publish",
    task: "tracer",
    runUrl: "https://example.test/runs/1",
    agentSucceeded: true,
    answer: { outcome: "done", summary: "Done." },
    start,
    commits: readCommits(publishCheckout, bundle, start),
    lintSettingsAreMerged: false,
  }).find((action) => action.kind === "comment")!;
  return comment.body;
}

const passed = (count: number) => `Commits that passed the checks: ${count}.`;

test("an agent's commits reach the other runner with every path they changed", () => {
  const first = commit({ "README.md": "Newer\n", "docs/with space.md": "Text\n" });
  const second = commit({ "docs/a.md": "Text\n" });
  expect(handOver()).toBe(2);
  expect(readCommits(publishCheckout, bundle, start)).toEqual([
    { id: first, parents: [start], changes: ["README.md", "docs/with space.md"].map((path) => ({ path, mode: "100644" })) },
    { id: second, parents: [first], changes: [{ path: "docs/a.md", mode: "100644" }] },
  ]);
  expect(verdict()).toContain(passed(2));
});

test("an agent without a commit hands over no bundle, and that is no failure", () => {
  write(workspace, { "README.md": "Not committed\n" });
  expect(handOver()).toBe(0);
  expect(existsSync(bundle)).toBe(false);
  expect(verdict()).toContain(passed(0));
});

test("the agent's commits are found on whatever branch it left them", () => {
  agent("switch", "--quiet", "--create", "other");
  commit({ "README.md": "Newer\n" });
  agent("switch", "--quiet", "--detach");
  expect(handOver()).toBe(1);
});

test("the agent's repository has no remote", () => expect(agent("remote")).toBe(""));

test("a file moved out of a closed path is refused, though git would call it a rename", () => {
  mkdirSync(join(workspace, "docs"));
  agent("mv", "factory/decide.ts", "docs/decide.ts");
  agent("config", "diff.renames", "copies");
  commit({});
  expect(agent("show", "--summary")).toContain("rename");
  handOver();
  expect(readCommits(publishCheckout, bundle, start)).toMatchObject([
    { changes: [{ path: "docs/decide.ts", mode: "100644" }, { path: "factory/decide.ts", mode: "000000" }] },
  ]);
  expect(verdict()).toMatch(/touch a path that no run may change[^]*factory\/decide\.ts/);
});

test("a closed path that a later commit puts back is refused", () => {
  commit({ "factory/decide.ts": "Other rules\n" });
  agent("revert", "--no-edit", "HEAD");
  expect(agent("diff", start, "HEAD")).toBe("");
  handOver();
  expect(verdict()).toContain("touch a path that no run may change");
});

test("a merge is refused, though git shows no change for it", () => {
  agent("switch", "--quiet", "--create", "side");
  commit({ "docs/a.md": "Text\n" });
  agent("switch", "--quiet", "main");
  commit({ "docs/b.md": "Text\n" });
  agent("merge", "--quiet", "--no-commit", "side");
  commit({ "factory/decide.ts": "Other rules\n" });
  handOver();
  expect(verdict()).toContain("do not build on the starting commit in one line");
});

test("commits with a history of their own are refused", () => {
  agent("switch", "--quiet", "--orphan", "other");
  commit({ "README.md": "Mine\n" });
  handOver();
  expect(verdict()).toContain("do not build on the starting commit in one line");
});

test("commits on an older commit than the starting commit are refused", () => {
  agent("switch", "--quiet", "--detach", "HEAD~1");
  commit({ "docs/a.md": "Text\n" });
  handOver();
  expect(verdict()).toContain("do not build on the starting commit in one line");
});

test("a bundle that needs a commit the repository does not have is refused", () => {
  const unknown = commit({ "docs/a.md": "Text\n" });
  commit({ "docs/b.md": "Text\n" });
  forge(`^${unknown}`);
  expect(verdict()).toContain("could not be read on top of the starting commit");
});

test("a bundle that is broken, cut off or carries another ref is refused", () => {
  commit({ "docs/a.md": "Text\n" });
  handOver();
  const whole = readFileSync(bundle);
  for (const content of ["no bundle", whole.subarray(0, whole.length - 30)]) {
    writeFileSync(bundle, content);
    expect(verdict()).toContain("could not be read on top of the starting commit");
  }
  agent("bundle", "create", "--quiet", bundle, "main", `^${start}`);
  expect(verdict()).toContain("could not be read on top of the starting commit");
});

test("a file that sends git to another repository is no bundle, and is refused", () => {
  commit({ "docs/a.md": "Text\n" });
  agent("update-ref", "refs/factory/handover", "HEAD");
  writeFileSync(bundle, `gitdir: ${join(workspace, ".git")}\n`);
  expect(verdict()).toContain("could not be read on top of the starting commit");
});

/** Commits a tree written by hand. Each entry is a mode, a name and what the name points to. */
function commitTree(entries: [mode: string, name: string | Buffer, object: string][]): void {
  const parts = entries.flatMap(([mode, name, object]) => [`${mode} `, name, "\0", Buffer.from(object, "hex")]);
  const tree = Buffer.concat(parts.map((part) => Buffer.from(part as string)));
  const id = run(workspace, ["hash-object", "-t", "tree", "-w", "--stdin", "--literally"], tree);
  agent("reset", "--soft", agent("commit-tree", id, "-p", "HEAD", "-m", "A tree written by hand"));
}

const blob = () => run(workspace, ["hash-object", "-w", "--stdin"], "Text\n");
const entry = (name: string): [string, string, string] => {
  const [mode, , object] = agent("ls-tree", "HEAD", name).split(/\s/);
  return [mode!.replace(/^0/, ""), name, object!];
};

test.for<[string, () => [string, string | Buffer, string][]]>([
  ["a path in capitals", () => [["40000", "FACTORY", agent("rev-parse", "HEAD:factory")]]],
  ["a character that macOS ignores", () => [["100644", "azure‍.yaml", blob()]]],
  ["bytes that are no text", () => [["100644", Buffer.from([0x61, 0xff]), blob()]]],
  ["a line break in a path", () => [["100644", "a\n::add-mask::b", blob()]]],
  ["a path with a slash in one name", () => [["100644", "factory/run.ts", blob()]]],
  ["git's own folder", () => [["40000", ".git", agent("rev-parse", "HEAD:factory")]]],
  ["the folder itself", () => [["40000", ".", agent("rev-parse", "HEAD:factory")]]],
  ["a symbolic link", () => [["120000", "a", blob()]]],
  ["a submodule", () => [["160000", "a", start]]],
  ["a name that is there twice", () => [entry("README.md"), ["100644", "README.md", blob()]]],
  ["names that are not in order", () => [["100644", "z", blob()], ["100644", "a", blob()]]],
])("a commit with %s is refused", ([, entries]) => {
  const own = entries();
  const names = own.map(([, name]) => name);
  const all = [entry("README.md"), entry("factory"), ...own].filter((each, index) => index > 1 || !names.includes(each[1]));
  // In git's order, except where the order is what is wrong.
  if (!names.includes("z")) all.sort(([, a], [, b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  commitTree(all);
  forge(`^${start}`);
  expect(verdict()).toContain("The factory refused the agent's commits.");
});

test("nothing the agent planted in its repository runs when its commits are taken out", () => {
  commit({ "docs/a.md": "Text\n", ".gitattributes": "* filter=planted diff=planted\n" });
  const proof = join(folder, "it-ran").replaceAll("\\", "/");
  const script = join(folder, "planted.sh").replaceAll("\\", "/");
  writeFileSync(script, `#!/bin/sh\necho ran >> "${proof}"\nexec "$@"\n`, { mode: 0o755 });
  const command = `sh ${script}`;
  for (const name of [
    "core.fsmonitor",
    "core.sshCommand",
    "core.pager",
    "core.alternateRefsCommand",
    "uploadpack.packObjectsHook",
    "filter.planted.clean",
    "filter.planted.smudge",
    "diff.planted.textconv",
    "diff.external",
    "gpg.program",
  ])
    agent("config", name, command);
  const hooks = join(workspace, ".git", "hooks");
  mkdirSync(hooks, { recursive: true });
  for (const hook of ["post-checkout", "reference-transaction", "pre-auto-gc", "post-index-change", "pre-push"])
    writeFileSync(join(hooks, hook), readFileSync(script), { mode: 0o755 });
  // It does run for a command in the agent's repository, so this test would notice.
  agent("status");
  expect(existsSync(proof)).toBe(true);
  rmSync(proof);

  expect(handOver()).toBe(1);
  expect(verdict()).toContain(passed(1));
  expect(existsSync(proof)).toBe(false);
});

// Built from parts, so that no secret scanner takes this file for a leak.
const secret = "ghs" + "_" + "FAKE".repeat(9);

test.for<[string, () => void]>([
  ["a file", () => commit({ "docs/a.md": `It is ${secret}\n` })],
  ["a file that a later commit takes out", () => [commit({ "docs/a.md": secret }), commit({ "docs/a.md": "" })]],
  ["a file that git takes for binary", () => commit({ "docs/a.bin": `\0${secret}`, ".gitattributes": "* -diff\n" })],
  ["a line that has a return in it", () => commit({ "docs/a.md": `a\r-${secret}\n` })],
  ["a message", () => commit({ "docs/a.md": "Text\n" }, `It is ${secret}`)],
  ["a path", () => commit({ [`docs/${secret}`]: "Text\n" })],
  [
    "a merge, for which git shows no change",
    () => {
      agent("switch", "--quiet", "--create", "side");
      commit({ "docs/a.md": "Text\n" });
      agent("switch", "--quiet", "main");
      commit({ "docs/b.md": "Text\n" });
      agent("merge", "--quiet", "--no-commit", "side");
      commit({ "docs/c.md": secret });
    },
  ],
  ["the known key of this run", () => commit({ "docs/a.md": "made-up-model-key\n" })],
])("commits with a secret in %s are not handed over", ([, commits]) => {
  commits();
  expect(handOver).toThrow("hold a secret");
  expect(existsSync(bundle)).toBe(false);
});

test("a commit beside a secret that was there before, or that takes it out, is handed over", () => {
  const origin = join(folder, "origin");
  write(origin, { "docs/old.md": `First\n${secret}\n` });
  run(origin, ["add", "--all"]);
  run(origin, ["commit", "--quiet", "--message", "Leak"]);
  run(agentCheckout, ["pull", "--quiet", origin, "main"]);
  rmSync(workspace, { recursive: true, maxRetries: 5 });
  prepareWorkspace(agentCheckout, workspace);
  commit({ "docs/old.md": `Other\n${secret}\n` });
  commit({ "docs/old.md": "" });
  expect(handOver()).toBe(2);
});

test("a repository the agent broke stops the hand-over", () => {
  rmSync(join(workspace, ".git"), { recursive: true, maxRetries: 5 });
  expect(handOver).toThrow("git fetch failed");
});

// Seen with Claude Code 2.1.347. A commit of everything stops at them, since git cannot add a device.
test("a commit of everything leaves out what the harness's sandbox puts into the work tree", () => {
  commit({ "docs/a.md": "Text\n", ".bashrc": "", ".mcp.json": "", ".claude/settings.json": "", "docs/.mcp.json": "" });
  expect(agent("show", "--name-only", "--format=").split("\n")).toEqual(["docs/.mcp.json", "docs/a.md"]);
});
