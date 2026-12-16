// The thin layer around decide.ts: reads GitHub into a snapshot, and carries out the actions that come back.
// The workflow runs it with Node alone, so it must not import a package.
// Usage: node factory/run.ts <claim|publish>
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { lintSettings, tasks } from "./commits.ts";
import { type Action, claimLabel, decide, type Snapshot } from "./decide.ts";
import { readCommits } from "./git.ts";
import { readItem } from "./item.ts";

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Fix: pass it in the workflow step that runs factory/run.ts.`);
  return value;
}

/** The numeric account ids in a setting, separated by commas. */
function ids(name: string): number[] {
  const entries = setting(name)
    .split(",")
    .map((entry) => entry.trim());
  if (!entries.every((entry) => /^[1-9]\d*$/.test(entry)))
    throw new Error(`${name} must hold numeric account ids. Fix: see factory/SETUP.md, step 5.`);
  return entries.map(Number);
}

const repository = setting("GITHUB_REPOSITORY");
const issue = `${setting("GITHUB_API_URL")}/repos/${repository}/issues/${setting("ISSUE_NUMBER")}`;

async function call(method: string, path: string, body?: object): Promise<Response> {
  const response = await fetch(`${issue}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${setting("APP_TOKEN")}`,
      "User-Agent": "factory",
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  // Taking off a label that is already off answers 404, and leaves the ticket as the action wants it.
  const alreadyOff = method === "DELETE" && response.status === 404;
  if (!response.ok && !alreadyOff)
    throw new Error(`${method} ${path} answered ${response.status}: ${await response.text()}`);
  return response;
}

const addLabel = (label: string) => call("POST", "/labels", { labels: [label] });
const removeLabel = (label: string) => call("DELETE", `/labels/${encodeURIComponent(label)}`);

async function readSnapshot(stage: string | undefined): Promise<Snapshot> {
  switch (stage) {
    case "claim": {
      // Read now and not from the event: a run that waited would see old labels and old text.
      const item = await readItem(
        setting("GITHUB_GRAPHQL_URL"),
        setting("APP_TOKEN"),
        repository,
        Number(setting("ISSUE_NUMBER")),
      );
      const [sender] = process.env.SENDER_ID ? ids("SENDER_ID") : [];
      const [app] = ids("FACTORY_APP_ID");
      return { stage, item, sender, trust: { owners: ids("FACTORY_TRUSTED_IDS"), app } };
    }
    case "publish": {
      // A checkout of main, where the script itself comes from.
      const checkout = setting("CHECKOUT");
      const results = setting("RESULTS_DIR");
      const start = setting("START_COMMIT");
      const agentSucceeded = setting("AGENT_RESULT") === "success";
      const name = process.env.TASK || "tracer";
      const task = tasks.find((task) => task === name);
      if (!task) throw new Error(`There is no task "${name}". Fix: set TASK to one of these: ${tasks.join(", ")}.`);
      return {
        stage,
        task,
        runUrl: `${setting("GITHUB_SERVER_URL")}/${repository}/actions/runs/${setting("GITHUB_RUN_ID")}`,
        agentSucceeded,
        answer: agentSucceeded ? readJson(join(results, "answer.json")) : undefined,
        start,
        commits: agentSucceeded ? readCommits(checkout, join(results, "commits.bundle"), start) : [],
        lintSettingsAreMerged: existsSync(join(checkout, lintSettings)),
        ...(task === "implement" && {
          zones: readJson(join(checkout, "factory", "zones.json")),
          labels: await readLabels(),
        }),
      };
    }
    default:
      throw new Error("Usage: node factory/run.ts <claim|publish>");
  }
}

/** What a file holds. One that cannot be read must not stop the release, so it is undefined. */
function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    console.error(`FAILED: reading ${basename(file)}:`, JSON.stringify(String(error)));
    return undefined;
  }
}

/** The ticket's labels as they are now. Like a file that cannot be read, they must not stop the release. */
async function readLabels(): Promise<string[] | undefined> {
  try {
    const response = await call("GET", "/labels?per_page=100");
    const labels: { name: string }[] = JSON.parse(await response.text());
    return labels.map(({ name }) => name);
  } catch (error) {
    console.error("FAILED: reading the ticket's labels:", JSON.stringify(String(error)));
    return undefined;
  }
}

/** Saves the checked text as files, the only form in which an agent step receives it. */
function writeInput(input: Record<string, string>): void {
  const folder = setting("INPUT_DIR");
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(input)) writeFileSync(join(folder, name), text);
}

// The return type makes a kind that is missing here a type error.
function carryOut(action: Action): Promise<Response> {
  switch (action.kind) {
    case "claim":
      writeInput(action.input);
      return addLabel(claimLabel);
    case "release":
      return removeLabel(claimLabel);
    case "addLabel":
      return addLabel(action.label);
    case "removeLabel":
      return removeLabel(action.label);
    case "comment":
      return call("POST", "/comments", { body: action.body });
  }
}

const actions = decide(await readSnapshot(process.argv[2]));
// As JSON on one line, so that no text of a ticket starts a line, where the runner would read it as a command.
console.log(`Actions: ${JSON.stringify(actions)}`);

// Reported before it is made: the workflow releases only a reported claim, and this step may die halfway.
if (actions.some((action) => action.kind === "claim")) appendFileSync(setting("GITHUB_OUTPUT"), "claimed=true\n");

// One refused action must not stop the rest, or a failed label could keep the owner from hearing about it.
for (const action of actions) {
  try {
    await carryOut(action);
  } catch (error) {
    console.error(`FAILED: ${action.kind}:`, error);
    process.exitCode = 1;
  }
}
