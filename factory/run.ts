// The thin layer around decide.ts: reads GitHub into a snapshot, and carries out the actions that come back.
// The workflow runs it with Node alone, so it must not import a package.
// Usage: node factory/run.ts <claim|publish>
import { appendFileSync } from "node:fs";
import { type Action, claimLabel, decide, type Snapshot } from "./decide.ts";

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Fix: pass it in the workflow step that runs factory/run.ts.`);
  return value;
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
      // Read now and not from the event: a run that waited would see old labels. A ticket holds at most 100.
      const labels = (await (await call("GET", "/labels?per_page=100")).json()) as { name: string }[];
      return { stage, labels: labels.map((label) => label.name) };
    }
    case "publish":
      return {
        stage,
        succeeded: setting("JOB_STATUS") === "success",
        runUrl: `${setting("GITHUB_SERVER_URL")}/${repository}/actions/runs/${setting("GITHUB_RUN_ID")}`,
      };
    default:
      throw new Error("Usage: node factory/run.ts <claim|publish>");
  }
}

// The return type makes a kind that is missing here a type error.
function carryOut(action: Action): Promise<Response> {
  switch (action.kind) {
    case "claim":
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
