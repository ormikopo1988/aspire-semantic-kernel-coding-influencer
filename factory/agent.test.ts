// Runs agent.ts as the workflow does, as its own process, with a scripted harness in the place of Claude Code.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Plays one turn of turns.json per start, and adds how it was started to calls.json. Both lie beside it, because
// agent.ts passes on no variable that could point to them.
const fakeHarness = `
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const file = (name) => import.meta.dirname + "/" + name;
const read = (name) => JSON.parse(readFileSync(file(name), "utf8"));
const calls = existsSync(file("calls.json")) ? read("calls.json") : [];
const turn = read("turns.json")[calls.length];
calls.push({ args: process.argv.slice(2), variables: Object.keys(process.env), input: readFileSync(0, "utf8") });
writeFileSync(file("calls.json"), JSON.stringify(calls));
for (const command of turn.commands ?? []) execFileSync("git", command, { stdio: "pipe" });
process.stdout.write(turn.lines.join("\\n") + (turn.hangs ? "" : "\\n"));
process.stderr.write(turn.errors ?? "");
if (turn.hangs) setInterval(() => {}, 1000);
process.exitCode = turn.exitCode ?? 0;
`;

const modelKey = "made-up-model-key-0123456789";
const answer = { outcome: "done", summary: "Nothing to do." };

/** The commands are git's, in the workspace, as an agent would run them. */
type Turn = { commands?: string[][]; lines: string[]; errors?: string; exitCode?: number; hangs?: boolean };
type Call = { args: string[]; variables: string[]; input: string };

const event = (fields: object) => JSON.stringify({ session_id: "session-1", ...fields });
const init = event({ type: "system", subtype: "init", claude_code_version: "2.1.347" });
const result = (fields: object) => event({ type: "result", subtype: "success", is_error: false, ...fields });
const toolResult = (content: string) => event({ type: "user", message: { role: "user", content: [{ content }] } });

// The shapes below are the ones Claude Code 2.1.347 gave in a container. A cost covers the conversation so far.
const valid = (cost = 0.05): Turn => ({ lines: [init, result({ structured_output: answer, total_cost_usd: cost })] });
const noAnswer = (cost: number): Turn => ({ lines: [init, result({ result: "I would rather not.", total_cost_usd: cost })] });
const stopped = (subtype: string, error: string, cost: number): Turn => ({
  lines: [init, result({ subtype, is_error: true, errors: [error], total_cost_usd: cost })],
  exitCode: 1,
});
const invalid = (cost: number) => stopped("error_max_structured_output_retries", "/outcome: must be equal to one", cost);

vi.setConfig({ testTimeout: 30_000 }); // Git starts slowly on Windows.

let folder: string;

const git = (where: string, ...args: string[]) => execFileSync("git", args, { cwd: where, encoding: "utf8", stdio: "pipe" });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "factory-agent-"));
  const checkout = join(folder, "checkout");
  git(folder, "init", "--quiet", checkout);
  const author = ["-c", "user.name=Someone", "-c", "user.email=someone@example.test"];
  git(checkout, ...author, "commit", "--quiet", "--allow-empty", "--message", "The starting commit");
  writeFileSync(join(folder, "harness.mjs"), fakeHarness);
  writeFileSync(join(folder, "prompt.md"), "Carry out the ticket.\n");
  writeFileSync(join(folder, "schema.json"), '{"type":"object"}');
  mkdirSync(join(folder, "input"));
  writeFileSync(join(folder, "input", "ticket.md"), '# A test ticket\n\nSay "hi" & $(stop)\n');
});

afterEach(() => rmSync(folder, { recursive: true, maxRetries: 5 }));

async function run(turns: Turn[], settings: Record<string, string> = {}) {
  writeFileSync(join(folder, "turns.json"), JSON.stringify(turns));
  for (const name of ["output", "summary"]) writeFileSync(join(folder, name), "");
  const env = {
    PATH: process.env.PATH,
    AGENT_FOLDER: join(folder, "agent"),
    ANSWER_SCHEMA: join(folder, "schema.json"),
    ANTHROPIC_API_KEY: modelKey,
    APP_TOKEN: "an-app-token",
    CHECKOUT: join(folder, "checkout"),
    GITHUB_OUTPUT: join(folder, "output"),
    GITHUB_STEP_SUMMARY: join(folder, "summary"),
    GITHUB_TOKEN: "a-github-token",
    INPUT_DIR: join(folder, "input"),
    MODEL: "claude-sonnet-5-5",
    PROMPT: join(folder, "prompt.md"),
    SPEND_LIMIT_USD: "0.50",
    TIME_LIMIT_MINUTES: "1",
    ...settings,
  };
  const command = [join(import.meta.dirname, "agent.ts"), process.execPath, join(folder, "harness.mjs")];
  const step = await new Promise<{ exitCode: number; log: string }>((resolve) => {
    const child = execFile(process.execPath, command, { env }, (_, output, errors) =>
      resolve({ exitCode: child.exitCode ?? -1, log: output + errors }),
    );
  });
  const read = (name: string) => readFileSync(join(folder, name), "utf8");
  const results = join(folder, "agent", "results");
  const names = existsSync(results) ? readdirSync(results) : [];
  return {
    ...step,
    output: read("output"),
    summary: read("summary"),
    calls: JSON.parse(read("calls.json")) as Call[],
    results: Object.fromEntries(names.map((name) => [name, readFileSync(join(results, name), "utf8")])),
  };
}

/** The value that follows a flag on the harness's command line. */
const flag = (call: Call | undefined, name: string) => call?.args[call.args.indexOf(name) + 1];

test("a valid answer becomes a file that later steps read as data, and the step passes", async () => {
  const { exitCode, calls, results } = await run([valid()]);
  expect(exitCode).toBe(0);
  expect(JSON.parse(results["answer.json"] ?? "")).toEqual(answer);
  expect(calls).toHaveLength(1);
});

test("a second prompt follows the first, before any text of the ticket", async () => {
  writeFileSync(join(folder, "more.md"), "You may also fix it.\n");
  const { calls } = await run([valid()], { PROMPT_PART: join(folder, "more.md") });
  expect(calls[0]?.input).toMatch(/^Carry out the ticket\.\n\nYou may also fix it\.\n\n<ticket\.md>/);
});

test("the checked text reaches the agent as written and in order, through the input and not the command line", async () => {
  for (const number of [1, 2, 10]) writeFileSync(join(folder, "input", `comment-${number}-owner.md`), `Note ${number}\n`);
  const { calls } = await run([valid()]);
  expect(calls[0]?.input).toMatch(/^Carry out the ticket\.\n[^]*Note 1\n[^]*Note 2\n[^]*Note 10\n/);
  expect(calls[0]?.input).toContain('<ticket.md>\n# A test ticket\n\nSay "hi" & $(stop)\n</ticket.md>');
  expect(calls[0]?.args.join(" ")).not.toContain("A test ticket");
});

test("the agent's environment holds only the listed variables, and no GitHub token", async () => {
  const { calls } = await run([valid()], { LANG: "C.UTF-8", DOTNET_ROOT: "/usr/share/dotnet", SECRET: "x" });
  // Windows gives every process some of its own. On Linux, where the factory runs, the list is exact.
  const windows = /^(HOMEDRIVE|HOMEPATH|LOGONSERVER|SYSTEMDRIVE|SYSTEMROOT|TEMP|TMP|USERDOMAIN|USERNAME|USERPROFILE|WINDIR)$/i;
  const others = calls[0]?.variables.filter((name) => process.platform !== "win32" || !windows.test(name));
  expect(others?.sort()).toEqual([
    "ANTHROPIC_API_KEY",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
    "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
    "DOTNET_ROOT",
    "HOME",
    "LANG",
    "MAX_STRUCTURED_OUTPUT_RETRIES",
    "PATH",
  ]);
});

test("commands run in a sandbox that must start, cannot be left, hides the key and reaches two registries", async () => {
  const { calls } = await run([valid()]);
  expect(JSON.parse(flag(calls[0], "--settings") ?? "")).toMatchObject({
    permissions: { allow: ["Bash"], blockReadsOutsideWorkingDirectories: true },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      credentials: { envVars: [{ name: "ANTHROPIC_API_KEY", mode: "deny" }] },
      network: { strictAllowlist: true, allowedDomains: ["registry.npmjs.org", "api.nuget.org"] },
    },
  });
});

test("an answer that is invalid twice is repaired in the same session without tools, from what is left to spend", async () => {
  const { exitCode, calls, results } = await run([invalid(0.1), invalid(0.15), valid(0.18)]);
  expect(exitCode).toBe(0);
  expect(JSON.parse(results["answer.json"] ?? "")).toEqual(answer);
  expect(calls.map((call) => flag(call, "--tools"))).toEqual(["Bash", "", ""]);
  expect(calls.map((call) => flag(call, "--max-budget-usd"))).toEqual(["0.5000", "0.4000", "0.3500"]);
  expect(calls.slice(1).map((call) => flag(call, "--resume"))).toEqual(["session-1", "session-1"]);
  expect(calls[1]?.input).toContain("/outcome: must be equal to one");
  expect(JSON.parse(results["run.json"] ?? "")).toMatchObject({ outcome: "valid", attempts: 3, costUsd: 0.18 });
});

test.for([
  ["invalid", invalid],
  ["missing", noAnswer],
] as const)("an answer that is %s three times fails the step, and nobody asks a fourth time", async ([, turn]) => {
  const { exitCode, calls, log, results } = await run([turn(0.1), turn(0.11), turn(0.12), valid()]);
  expect(exitCode).toBe(1);
  expect(calls).toHaveLength(3);
  expect(log).toContain("FAILED (invalid):");
  expect(Object.keys(results).sort()).toEqual(["run.json", "transcript.jsonl"]);
});

test("a run that reaches its spend limit stops there, fails the step and still says what it cost", async () => {
  const overBudget = stopped("error_max_budget_usd", "Reached maximum budget ($0.5)", 0.53);
  const { exitCode, calls, log, results, summary } = await run([overBudget, valid()]);
  expect(exitCode).toBe(1);
  expect(calls).toHaveLength(1);
  expect(log).toContain('FAILED (over budget): "Reached maximum budget ($0.5)');
  expect(JSON.parse(results["run.json"] ?? "")).toMatchObject({ outcome: "over budget", costUsd: 0.53 });
  expect(summary).toContain("| costUsd | 0.53 |");
});

test("an invalid answer is not repaired once the spend limit is used up", async () => {
  const { exitCode, calls, log } = await run([invalid(0.5), valid()]);
  expect({ exitCode, calls: calls.length }).toEqual({ exitCode: 1, calls: 1 });
  expect(log).toContain("FAILED (over budget):");
});

test("an error from the model API fails the step with the harness's message, and is not taken for an answer", async () => {
  const refused = { lines: [init, result({ is_error: true, result: "Invalid API key", total_cost_usd: 0 })], exitCode: 1 };
  const { exitCode, calls, log } = await run([refused, valid()]);
  expect({ exitCode, calls: calls.length }).toEqual({ exitCode: 1, calls: 1 });
  expect(log).toContain('FAILED (failed): "Invalid API key');
});

test("a harness that ends without a result fails the step, with its message in the log and its transcript kept", async () => {
  const crashed = { lines: [init, toolResult("The last thing it did")], errors: "Out of memory", exitCode: 134 };
  const { exitCode, calls, log, results } = await run([crashed, valid()]);
  expect({ exitCode, calls: calls.length }).toEqual({ exitCode: 1, calls: 1 });
  expect(log).toMatch(/FAILED \(failed\): "The harness gave no result\..*Out of memory/);
  expect(results["transcript.jsonl"]).toContain("The last thing it did");
});

test("a harness that hangs is stopped at the time limit, and its transcript is kept", async () => {
  const hanging = { lines: [init, toolResult("The last thing it did"), '{"half a li'], hangs: true };
  const { exitCode, log, results } = await run([hanging], { TIME_LIMIT_MINUTES: "0.02" });
  expect(exitCode).toBe(1);
  expect(log).toContain("FAILED (out of time):");
  expect(results["transcript.jsonl"]).toContain("The last thing it did");
  expect(results["transcript.jsonl"]).not.toContain("half a li");
});

// Built from parts, so that no secret scanner takes this file for a leak.
const planted: [string, string][] = [
  ["the model key of this run", modelKey],
  ["a model key", "sk-ant-" + "api03-" + "FAKE".repeat(20)],
  ["a token of a GitHub App", "ghs" + "_" + "FAKE".repeat(9)],
  ["a personal GitHub token", "github" + "_pat_" + "FAKE".repeat(15)],
  ["an npm token", "npm" + "_" + "FAKE".repeat(9)],
  ["an AWS key", "AKIA" + "FAKE".repeat(4)],
  ["a signed token", ["eyJ" + "FAKE".repeat(5), "eyJ" + "FAKE".repeat(5), "FAKE".repeat(5)].join(".")],
  ["a private key", `-----BEGIN RSA PRIVATE ${"KEY"}-----\n${"FAKE\n".repeat(9)}-----END RSA PRIVATE ${"KEY"}-----`],
  ["a private key cut off halfway", `-----BEGIN PRIVATE ${"KEY"}-----\n${"FAKE\n".repeat(9)}`],
  ["an Azure key", "AccountKey=" + "FAKE".repeat(20) + "=="],
  ["a password in an address", "https://someone:" + "FAKE".repeat(3) + "@example.test"],
];

test.for(planted)("%s is in none of the files and not in the log, and the text around it stays", async ([, secret]) => {
  const answered = result({ structured_output: { outcome: "done", summary: `It is ${secret}` }, total_cost_usd: 0.01 });
  const { exitCode, log, output, results } = await run([{ lines: [init, toolResult(`before\n${secret}\n(after)`), answered] }]);
  expect(exitCode).toBe(0);
  expect(output).toBe("cleaned=true\n");
  expect(Object.keys(results).sort()).toEqual(["answer.json", "run.json", "transcript.jsonl"]);
  const published = Object.values(results).join("") + log;
  expect(published).not.toContain(secret.includes("FAKE") ? "FAKE" : secret);
  expect(results["transcript.jsonl"]).toMatch(/before\\n.*\[removed: .*\(after\)/);
  expect(results["answer.json"]).toContain("It is ");
});

test("the harness's own error reaches the log without its key, and cannot give the runner a command", async () => {
  const { log } = await run([stopped("error_during_execution", `Bad key ${modelKey}\n::add-mask::a`, 0)]);
  expect(log).toContain("Bad key [removed: known secret]");
  expect(log).not.toMatch(/^::/m);
});

test("a secret that cleaning cannot take out fails the step, and no file is left to upload", async () => {
  const escaped = toolResult(modelKey).replace("made-up", "\\u006dade-up");
  const { exitCode, output, results } = await run([{ lines: [init, escaped, ...valid().lines] }]);
  expect(exitCode).toBe(1);
  expect(output).toBe("");
  expect(results).toEqual({});
});

const commit = (message: string) => ["commit", "--quiet", "--allow-empty", "--message", message];

test("the agent's commits become a bundle on top of the starting commit, beside its answer", async () => {
  const { exitCode, log, results } = await run([{ ...valid(), commands: [commit("One"), commit("Two")] }]);
  expect(exitCode).toBe(0);
  expect(Object.keys(results).sort()).toEqual(["answer.json", "commits.bundle", "run.json", "transcript.jsonl"]);
  expect(log).toContain("Commits: 2");
  const checkout = join(folder, "checkout");
  const start = git(checkout, "rev-parse", "HEAD").trim();
  expect(git(checkout, "bundle", "verify", join(folder, "agent", "results", "commits.bundle"))).toContain(start);
});

test("a run that did not end well hands over no commits", async () => {
  const { exitCode, results } = await run([{ ...stopped("error_max_budget_usd", "Over", 0.5), commands: [commit("One")] }]);
  expect(exitCode).toBe(1);
  expect(Object.keys(results).sort()).toEqual(["run.json", "transcript.jsonl"]);
});

test("commits with the model key in them fail the step, and only the cleaned files are left to upload", async () => {
  const { exitCode, output, log, results } = await run([{ ...valid(), commands: [commit(`It is ${modelKey}`)] }]);
  expect(exitCode).toBe(1);
  expect(output).toBe("cleaned=true\n");
  expect(log).toContain("The agent's commits hold a secret");
  expect(log).not.toContain(modelKey);
  expect(Object.keys(results).sort()).toEqual(["answer.json", "run.json", "transcript.jsonl"]);
});

test("for a PR the agent works on its newest commit, beside a branch at the base, and hands over only its own commits", async () => {
  const checkout = join(folder, "checkout");
  const author = ["-c", "user.name=Someone", "-c", "user.email=someone@example.test"];
  const base = git(checkout, "rev-parse", "HEAD").trim();
  git(checkout, "switch", "--quiet", "--create", "a-pr");
  git(checkout, ...author, "commit", "--quiet", "--allow-empty", "--message", "The PR's commit");
  const head = git(checkout, "rev-parse", "HEAD").trim();
  // As on the runner: main is checked out, and the PR is only known by its commit.
  git(checkout, "switch", "--quiet", "--detach", base);
  git(checkout, "branch", "--quiet", "-D", "a-pr");

  const commands = [["tag", "seen-base", "base"], ["tag", "seen-head"], commit("A fix")];
  const { exitCode, log } = await run([{ ...valid(), commands }], { BASE_COMMIT: base, HEAD_COMMIT: head });
  expect(exitCode).toBe(0);
  expect(log).toContain("Commits: 1");
  const workspace = join(folder, "agent", "workspace");
  expect(git(workspace, "rev-parse", "seen-base", "seen-head").trim().split("\n")).toEqual([base, head]);
});

test("a PR whose commit is gone stops the step before the harness starts", async () => {
  const base = git(join(folder, "checkout"), "rev-parse", "HEAD").trim();
  await expect(run([valid()], { BASE_COMMIT: base, HEAD_COMMIT: "c".repeat(40) })).rejects.toThrow("calls.json");
});
