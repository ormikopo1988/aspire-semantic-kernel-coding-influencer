// The thin layer around decide.ts: reads GitHub into a snapshot, and carries out the actions that come back.
// The workflow runs it with Node alone, so it must not import a package.
// Usage: node factory/run.ts <claim|publish>
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lintSettings } from "./commits.ts";
import { type Action, claimLabel, type ClaimedPullRequest, decide, type Snapshot, type TaskName, tasks } from "./decide.ts";
import { readChangedLines, readToolOutputs } from "./evidence.ts";
import { ensureCommit, git, pushCommit, readCommits, rewriteCommits } from "./git.ts";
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

function readTask(): TaskName {
  const task = setting("TASK");
  if (!Object.hasOwn(tasks, task))
    throw new Error(`TASK is "${task}". Fix: make it one of these: ${Object.keys(tasks).join(", ")}.`);
  return task as TaskName;
}

const repository = setting("GITHUB_REPOSITORY");
const repositoryUrl = `${setting("GITHUB_API_URL")}/repos/${repository}`;
const gitUrl = `${setting("GITHUB_SERVER_URL")}/${repository}.git`;
/** The ticket or the PR of this run. To GitHub's labels and comments, a PR is an issue too. */
const issue = `${repositoryUrl}/issues/${setting("ISSUE_NUMBER")}`;

/** GitHub's answer when it did not do what was asked. */
class Refused extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call(method: string, path: string, body?: object, base = issue): Promise<Response> {
  const response = await fetch(`${base}${path}`, {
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
    throw new Refused(`${method} ${path} answered ${response.status}: ${await response.text()}`, response.status);
  return response;
}

const addLabel = (label: string) => call("POST", "/labels", { labels: [label] });
const removeLabel = (label: string) => call("DELETE", `/labels/${encodeURIComponent(label)}`);

/** Posts a review that only comments. Nothing here sends another kind. */
const postReview = (review: object) =>
  call("POST", "/reviews", { ...review, event: "COMMENT" }, `${repositoryUrl}/pulls/${setting("ISSUE_NUMBER")}`);

async function review({ commit, body, comments, bodyWithoutComments }: Extract<Action, { kind: "review" }>) {
  try {
    await postReview({ commit_id: commit, body, comments: comments.map((each) => ({ ...each, side: "RIGHT" })) });
  } catch (error) {
    // For one line outside its own diff, or a commit that is no longer in the PR, GitHub refuses all of the review.
    if (!(error instanceof Refused && error.status === 422)) throw error;
    console.error("GitHub refused this review, so it is posted without comments:", JSON.stringify(error.message));
    await postReview({ body: bodyWithoutComments });
  }
}

async function markReady(id: string) {
  const query = "mutation ($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }";
  const response = await call("POST", "", { query, variables: { id } }, setting("GITHUB_GRAPHQL_URL"));
  const { errors } = await response.json();
  // GraphQL answers 200 for a change that failed too.
  if (errors) throw new Error(`Taking the draft state off failed: ${JSON.stringify(errors)}`);
}

/** The newest commit of a branch, or nothing when there is no such branch. */
async function readTip(branch: string): Promise<string | undefined> {
  const path = `/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`;
  try {
    const response = await call("GET", path, undefined, repositoryUrl);
    return (await response.json()).object.sha;
  } catch (error) {
    if (error instanceof Refused && error.status === 404) return undefined;
    throw error;
  }
}

/** Says whether the commits are on the branch now. */
async function push({ branch, isNew, start, commits }: Extract<Action, { kind: "push" }>): Promise<boolean> {
  // Git refuses to push over a commit that is new. It would not notice that one was taken back, and bring it back.
  const tip = await readTip(branch);
  if (tip !== (isNew ? undefined : start)) {
    console.log(`Nothing is pushed to ${JSON.stringify(branch)}, which is at ${tip ?? "no commit"}.`);
    return false;
  }
  const name = `${setting("APP_SLUG")}[bot]`;
  const author = { name, email: `${ids("FACTORY_APP_ID")[0]}+${name}@users.noreply.github.com` };
  const checkout = setting("CHECKOUT");
  pushCommit(checkout, gitUrl, rewriteCommits(checkout, start, commits, author), branch, setting("APP_TOKEN"));
  return true;
}

async function readSnapshot(stage: string | undefined): Promise<Snapshot> {
  if (stage === "claim") return readClaim(readTask());
  if (stage === "publish") return readEnding(readTask());
  throw new Error("Usage: node factory/run.ts <claim|publish>");
}

async function readClaim(task: TaskName): Promise<Snapshot> {
  // Read now and not from the event: a run that waited would see old labels and old text.
  const read = (number: number) => readItem(setting("GITHUB_GRAPHQL_URL"), setting("APP_TOKEN"), repository, number);
  const item = await read(Number(setting("ISSUE_NUMBER")));
  const numbers = item.pullRequest?.tickets ?? [];
  const tickets = await Promise.all(numbers.map(async (number) => ({ number, item: await read(number) })));
  const [sender] = process.env.SENDER_ID ? ids("SENDER_ID") : [];
  const [app] = ids("FACTORY_APP_ID");
  return { stage: "claim", task, item, tickets, sender, trust: { owners: ids("FACTORY_TRUSTED_IDS"), app: app! } };
}

async function readEnding(task: TaskName): Promise<Snapshot> {
  // A checkout of main, where the script itself comes from.
  const checkout = setting("CHECKOUT");
  const results = setting("RESULTS_DIR");
  const agentSucceeded = setting("AGENT_RESULT") === "success";
  const readResult = (name: string) => readFileSync(join(results, name), "utf8");
  const bundle = join(results, "commits.bundle");
  const lintSettingsAreMerged = existsSync(join(checkout, lintSettings));
  const ending = {
    stage: "publish",
    runUrl: `${setting("GITHUB_SERVER_URL")}/${repository}/actions/runs/${setting("GITHUB_RUN_ID")}`,
    agentSucceeded,
    answer: agentSucceeded ? await attempt("the agent's answer", () => JSON.parse(readResult("answer.json"))) : undefined,
  } as const;

  if (task === "review") {
    const pullRequest: ClaimedPullRequest = JSON.parse(setting("PULL_REQUEST"));
    const evidence = agentSucceeded ? await readEvidence(checkout, readResult, pullRequest) : noEvidence;
    const { head } = pullRequest;
    const hasCommits = agentSucceeded && existsSync(bundle);
    if (hasCommits) await attempt("the commit that was reviewed", () => ensureCommit(checkout, gitUrl, head));
    return {
      ...{ ...ending, task, pullRequest, ...evidence, lintSettingsAreMerged },
      runId: setting("GITHUB_RUN_ID"),
      number: Number(setting("ISSUE_NUMBER")),
      commits: hasCommits ? readCommits(checkout, bundle, head, true) : [],
    };
  }

  const start = setting("START_COMMIT");
  return {
    ...ending,
    task,
    start,
    commits: agentSucceeded ? readCommits(checkout, bundle, start) : [],
    lintSettingsAreMerged,
    ...(task === "implement" && {
      zones: await attempt("zones.json", () => JSON.parse(readFileSync(join(checkout, "factory", "zones.json"), "utf8"))),
      labels: await attempt("the ticket's labels", readLabels),
    }),
  };
}

/** The ticket's labels as they are now. */
async function readLabels(): Promise<string[]> {
  const response = await call("GET", "/labels?per_page=100");
  const labels: { name: string }[] = await response.json();
  return labels.map(({ name }) => name);
}

const noEvidence = { standards: undefined, toolOutputs: [], changedLines: new Map<string, number[]>() };

async function readEvidence(checkout: string, readResult: (name: string) => string, { base, head }: ClaimedPullRequest) {
  const standards = await attempt("the standards", () => git(checkout, ["show", `${base}:docs/standards.md`]));
  const toolOutputs = await attempt("the transcript", () => readToolOutputs(readResult("transcript.jsonl")));
  // GitHub's own comparison, because by the same one it judges where a comment may stand.
  const changedLines = await attempt("the changed lines", async () => {
    const response = await call("GET", `/compare/${base}...${head}`, undefined, repositoryUrl);
    return readChangedLines((await response.json()).files);
  });
  return {
    standards,
    toolOutputs: toolOutputs ?? noEvidence.toolOutputs,
    changedLines: changedLines ?? noEvidence.changedLines,
  };
}

/** For what the release must not depend on: something that cannot be read is undefined. */
async function attempt<T>(what: string, read: () => T | Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    console.error(`FAILED: reading ${what}:`, JSON.stringify(String(error)));
    return undefined;
  }
}

/** Saves the checked text as files, the only form in which an agent step receives it. */
function writeInput(input: Record<string, string>): void {
  const folder = setting("INPUT_DIR");
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(input)) writeFileSync(join(folder, name), text);
}

// The default makes a kind that is missing here a type error.
async function carryOut(action: Action): Promise<void> {
  switch (action.kind) {
    case "claim":
      writeInput(action.input);
      await addLabel(claimLabel);
      break;
    case "release":
      await removeLabel(claimLabel);
      break;
    case "addLabel":
      await addLabel(action.label);
      break;
    case "removeLabel":
      await removeLabel(action.label);
      break;
    case "comment":
      await call("POST", "/comments", { body: action.body });
      break;
    case "review":
      await review(action);
      break;
    case "markReady":
      await markReady(action.id);
      break;
    case "push": {
      const isPushed = await push(action).catch((error) => {
        report(action, error);
        return false;
      });
      await carryOutAll(isPushed ? action.ifPushed : action.ifNot);
      break;
    }
    case "openDraftPr": {
      const { title, body, branch: head, base } = action;
      await call("POST", "/pulls", { title, body, head, base, draft: true }, repositoryUrl);
      break;
    }
    default:
      action satisfies never;
  }
}

/** One refused action must not stop the rest, or a failed label could keep the owner from hearing about it. */
async function carryOutAll(actions: Action[]): Promise<void> {
  const failed = new Set<Action["kind"]>();
  for (const action of actions) {
    if (action.kind === "markReady" && failed.has("review")) {
      console.error("markReady was left out: a PR becomes ready only once its verdict is posted.");
      continue;
    }
    try {
      await carryOut(action);
    } catch (error) {
      report(action, error);
      failed.add(action.kind);
    }
  }
}

function report({ kind }: Action, error: unknown): void {
  console.error(`FAILED: ${kind}:`, error);
  process.exitCode = 1;
}

const actions = decide(await readSnapshot(process.argv[2]));
// As JSON on one line, so that no text of a ticket starts a line, where the runner would read it as a command.
console.log(`Actions: ${JSON.stringify(actions)}`);

// Reported before it is made: the workflow releases only a reported claim, and this step may die halfway.
const claim = actions.find((action) => action.kind === "claim");
if (claim) {
  // The name of the branch is the only text in it that anyone wrote. As JSON, it cannot start a line of its own.
  const pullRequest = claim.pullRequest ? `pull-request=${JSON.stringify(claim.pullRequest)}\n` : "";
  appendFileSync(setting("GITHUB_OUTPUT"), `claimed=true\n${pullRequest}`);
}

await carryOutAll(actions);
