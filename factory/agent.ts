// The agent step: runs the pinned harness on the ticket in a copy of CHECKOUT. It leaves the answer, the commits as a
// bundle, the cleaned transcript and what the run cost as files in AGENT_FOLDER/results, and nothing else leaves the
// agent's job. Spec: docs/factory/spec.md, build steps 9 and 10.
// Usage: node factory/agent.ts <the command that starts the harness>
// Give this step the model key and never a GitHub token.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { clean, cleanLines } from "./clean.ts";
import { bundleCommits, prepareWorkspace } from "./git.ts";

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Fix: pass it in the workflow step that runs factory/agent.ts.`);
  return value;
}

function positive(name: string): number {
  const value = Number(setting(name));
  if (!(value > 0)) throw new Error(`${name} is "${setting(name)}". Fix: set it to a number above 0.`);
  return value;
}

const [harness, ...harnessArgs] = process.argv.slice(2);
if (!harness) throw new Error("Usage: node factory/agent.ts <the command that starts the harness>");
const modelKey = setting("ANTHROPIC_API_KEY");
const model = setting("MODEL");
const spendLimit = positive("SPEND_LIMIT_USD");
const timeLimit = positive("TIME_LIMIT_MINUTES");
const schema = readFileSync(setting("ANSWER_SCHEMA"), "utf8");
// The second part is there only for some runs, such as a review that may also fix.
const prompts = [setting("PROMPT"), process.env.PROMPT_PART].filter((path) => path).map((path) => readFileSync(path!, "utf8"));
// The checked text that the claim saved: ticket.md and the trusted comments.
const inputFolder = setting("INPUT_DIR");
const inputNames = readdirSync(inputFolder).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
const texts = inputNames.map((name) => `<${name}>\n${readFileSync(join(inputFolder, name), "utf8")}</${name}>\n`);

const maxAttempts = 3; // The first answer and two repairs.
const checkout = setting("CHECKOUT");
// For a PR: both come from the claim, and the checkout holds both commits.
const pullRequest = process.env.HEAD_COMMIT ? { base: setting("BASE_COMMIT"), head: setting("HEAD_COMMIT") } : undefined;
const folder = resolve(setting("AGENT_FOLDER"));
const workspace = join(folder, "workspace");
const home = join(folder, "home");
// npm and dotnet write here. Opening all of home would let a command plant a .bashrc, which the harness's next start
// reads outside the sandbox.
const caches = [".npm", ".nuget", ".dotnet", ".local/share"].map((name) => join(home, name));
for (const path of caches) mkdirSync(path, { recursive: true });
prepareWorkspace(checkout, workspace, pullRequest);

// Everything the harness gets. Nothing else of this step's environment is passed on.
const environment: NodeJS.ProcessEnv = {
  ANTHROPIC_API_KEY: modelKey,
  HOME: home,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  CLAUDE_CODE_MAX_OUTPUT_TOKENS: "32000", // Spend can pass its limit by one response. This bounds by how much.
  MAX_STRUCTURED_OUTPUT_RETRIES: "1", // This step counts the repairs, not the harness.
};
for (const name of ["PATH", "LANG", "DOTNET_ROOT"]) if (process.env[name]) environment[name] = process.env[name];

const harnessSettings = {
  // Every command is allowed because none can leave the sandbox. Without this the harness refuses the ones it cannot parse.
  permissions: { allow: ["Bash"], blockReadsOutsideWorkingDirectories: true },
  sandbox: {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    credentials: { envVars: [{ name: "ANTHROPIC_API_KEY", mode: "deny" }] },
    filesystem: { allowRead: caches, allowWrite: caches },
    network: { strictAllowlist: true, allowedDomains: ["registry.npmjs.org", "api.nuget.org"] },
  },
};

/** The fields this step reads from the harness's last event. */
type Result = {
  subtype: string;
  is_error: boolean;
  total_cost_usd: number; // Of the whole conversation, also after a resume.
  structured_output?: unknown;
  result?: string;
  errors?: string[];
};

const started = Date.now();
const deadline = started + timeLimit * 60_000;
let transcript = "";
let harnessErrors = "";
let harnessVersion = "";
let sessionId = "";
let outOfTime = false;

async function runHarness(input: string, budget: number, more: string[]): Promise<Result | undefined> {
  const args = [
    ...["--bare", "--print", "--verbose", "--output-format", "stream-json"],
    ...["--model", model, "--max-budget-usd", budget.toFixed(4), "--json-schema", schema],
    ...["--permission-mode", "dontAsk", "--setting-sources", "", "--settings", JSON.stringify(harnessSettings)],
    ...more,
  ];
  const child = spawn(harness!, [...harnessArgs, ...args], { cwd: workspace, env: environment });
  const timer = setTimeout(() => {
    outOfTime = true;
    child.kill();
  }, deadline - Date.now());
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (text) => (output += text));
  child.stderr.setEncoding("utf8").on("data", (text) => (harnessErrors += text));
  child.stdin.on("error", () => {}); // A harness that refuses to start closes it early. Its own message says why.
  child.stdin.end(input);
  await new Promise((done, failed) => child.on("close", done).on("error", failed));
  clearTimeout(timer);

  transcript += output.endsWith("\n") ? output : `${output}\n`;
  let result: Result | undefined;
  for (const line of output.split("\n").slice(0, -1)) {
    if (!line.startsWith("{")) continue;
    const event = JSON.parse(line);
    sessionId = event.session_id ?? sessionId;
    harnessVersion = event.claude_code_version ?? harnessVersion;
    if (event.type === "result") result = event;
  }
  return result;
}

type Ending = {
  outcome: "valid" | "invalid" | "over budget" | "out of time" | "failed";
  attempts: number;
  costUsd: number | "unknown";
  answer?: unknown;
  reason?: string;
};

async function work(): Promise<Ending> {
  let input = [...prompts, ...texts].join("\n");
  let more = ["--tools", "Bash"];
  let costUsd = 0;
  for (let attempts = 1; ; attempts++) {
    // The harness counts only its own start against its limit, and this limit covers the whole run.
    const result = await runHarness(input, spendLimit - costUsd, more);
    if (outOfTime)
      return { outcome: "out of time", attempts, costUsd: "unknown", reason: `It took over ${timeLimit} minutes.` };
    if (!result) return { outcome: "failed", attempts, costUsd: "unknown", reason: "The harness gave no result." };
    costUsd = result.total_cost_usd;
    const reason = result.errors?.join(" ") ?? (result.is_error ? result.result : "The answer is missing.");
    if (result.subtype === "error_max_budget_usd") return { outcome: "over budget", attempts, costUsd, reason };
    const refused = result.subtype === "error_max_structured_output_retries";
    if (result.is_error && !refused) return { outcome: "failed", attempts, costUsd, reason };
    if (!refused && result.structured_output !== undefined)
      return { outcome: "valid", attempts, costUsd, answer: result.structured_output };
    if (attempts === maxAttempts) return { outcome: "invalid", attempts, costUsd, reason };
    if (costUsd >= spendLimit)
      return { outcome: "over budget", attempts, costUsd, reason: "Nothing is left to repair the answer with." };
    input = `Your answer was not accepted. ${reason}\nDo no further work. Give the answer again in the required form.`;
    more = ["--resume", sessionId, "--tools", ""];
  }
}

const { outcome, attempts, costUsd, answer, reason } = await work();

const run = {
  outcome,
  attempts,
  costUsd: typeof costUsd === "number" ? Number(costUsd.toFixed(4)) : costUsd,
  spendLimitUsd: spendLimit,
  seconds: Math.round((Date.now() - started) / 1000),
  model,
  harness: harnessVersion,
};
// Reported before the cleaning, which may stop this step. It holds nothing the agent wrote.
console.log(`Agent step: ${JSON.stringify(run)}`);
const rows = Object.entries(run).map(([name, value]) => `| ${name} | ${value} |\n`);
appendFileSync(setting("GITHUB_STEP_SUMMARY"), `| Agent step | |\n| --- | --- |\n${rows.join("")}`);
if (outcome !== "valid") {
  // As JSON on one line, so that no text of the agent starts a line, where the runner would read it as a command.
  console.error(`FAILED (${outcome}): ${JSON.stringify(clean(`${reason}\n${harnessErrors}`, [modelKey]))}`);
  process.exitCode = 1;
}

// All of it is cleaned before any of it is written, so that a failed cleaning leaves nothing to upload.
const files: Record<string, string> = {
  "transcript.jsonl": cleanLines(transcript, [modelKey]),
  "run.json": cleanLines(JSON.stringify(run), [modelKey]),
};
if (answer !== undefined) files["answer.json"] = cleanLines(JSON.stringify(answer), [modelKey]);
const results = join(folder, "results");
mkdirSync(results);
for (const [name, text] of Object.entries(files)) writeFileSync(join(results, name), text);
appendFileSync(setting("GITHUB_OUTPUT"), "cleaned=true\n");

// Last, because it stops this step when the commits cannot be handed over, and the transcript is needed then.
if (outcome === "valid")
  console.log(
    `Commits: ${bundleCommits(workspace, checkout, join(results, "commits.bundle"), [modelKey], pullRequest?.head)}`,
  );
