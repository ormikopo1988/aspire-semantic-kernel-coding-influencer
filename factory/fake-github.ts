// A fake GitHub that keeps one ticket in memory, and run.ts as the workflow runs it: as its own process, against that.
// Importing this file sets both up before each test and clears them away after it.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import { git as anyGit, serveGit } from "./fake-git.ts";
import { bundleCommits, prepareWorkspace } from "./git.ts";

export const owner = { __typename: "User", databaseId: 4105189 };
export const app = { __typename: "Bot", databaseId: 369840361 };
export const outsider = { __typename: "User", databaseId: 583231 };

vi.setConfig({ testTimeout: 30_000 }); // Git starts slowly on Windows.

type Fake = {
  ticket: { labels: string[]; comments: string[] };
  /** What a run posted on the PR: its reviews as they were sent, the id that was made ready, and the new PRs. */
  posted: { reviews: Record<string, unknown>[]; ready: string[]; pullRequests: unknown[] };
  /** The ticket that the PR closes, as GraphQL tells about it. */
  closes: Record<string, unknown>;
  /** The files of the PR, as the comparison with its base lists them. */
  changedFiles: unknown;
  /** Whether the fake GitHub takes a review with comments beside lines. */
  takesComments: boolean;
  /** What GraphQL tells about the ticket, beside its labels. Its lists are whole here, and answerQuery cuts them up. */
  told: Record<"userContentEdits" | "timelineItems" | "comments", unknown[]> & Record<string, unknown>;
  /** Changes what GraphQL answers, as a query that fails in part would. */
  spoil: (answer: any) => unknown;
  /** Requests the fake GitHub answers with a 500, such as "POST /comments". */
  broken: string[];
  folder: string;
  /** The fake GitHub's own. */
  address: string;
  startCommit: string;
  /** The newest commit of the PR, when it was claimed. */
  headCommit: string;
  /** What the next question for a branch gets as its newest commit, in the place of the truth. */
  outdatedTip: string | undefined;
};
/** What the tests set and look at. beforeEach fills it. */
export const fake = {} as Fake;
let github: Server;

beforeEach(async () => {
  fake.startCommit = "a".repeat(40);
  fake.headCommit = "c".repeat(40);
  fake.outdatedTip = undefined;
  fake.ticket = { labels: [], comments: [] };
  fake.posted = { reviews: [], ready: [], pullRequests: [] };
  fake.closes = { __typename: "Issue", title: "Greet the user", ...text(owner, "Say hello."), ...noHistory() };
  fake.changedFiles = [];
  fake.takesComments = true;
  fake.told = {
    __typename: "Issue",
    title: "Fix the typo",
    ...text(owner, "It is in the README."),
    userContentEdits: [],
    timelineItems: [labeled("agent:tracer", owner)],
    comments: [],
  };
  fake.spoil = (answer) => answer;
  fake.broken = [];
  fake.folder = mkdtempSync(join(tmpdir(), "factory-run-"));
  github = createServer(async (request, response) => {
    if (request.url!.startsWith("/owner/repository.git/")) return serveGit(request, response, fake.folder);
    let text = "";
    for await (const chunk of request) text += chunk;
    const [status, body] = answer(`${request.method} ${request.url}`, request.headers.authorization, text);
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
  fake.address = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((resolve) => github.close(resolve));
  rmSync(fake.folder, { recursive: true });
});

export const labeled = (name: string, actor: unknown) => ({ __typename: "LabeledEvent", label: { name }, actor });
export const renamed = (actor: unknown) => ({ __typename: "RenamedTitleEvent", actor });
/** Newest first, and the original text last, as GitHub lists them. */
export const edits = (...editors: unknown[]) => editors.map((editor) => ({ editor }));
export const list = (nodes: unknown[], hasNextPage = false) => ({ pageInfo: { hasNextPage, endCursor: "cursor" }, nodes });
/** A text nobody edited. */
export const text = (author: unknown, body: string) => ({ author, body, lastEditedAt: null, userContentEdits: list([]) });

export const noHistory = () => ({ labels: { nodes: [] }, timelineItems: list([]), comments: list([]) });
export const thisRepository = { id: "R_this" };
/** What only a PR has. */
export const pr = {
  __typename: "PullRequest",
  id: "PR_7",
  isDraft: true,
  headRefOid: "c".repeat(40),
  headRefName: "fix-typo",
  headRepository: thisRepository,
  baseRef: { name: "main", target: { oid: "b".repeat(40) } },
  baseRepository: { defaultBranchRef: { name: "main" } },
  closingIssuesReferences: list([]),
};

/** A page of two. GitHub gives an empty page no cursor. */
export function cut(nodes: unknown[], after: string | null) {
  const start = after ? Number(after.replace("cursor:", "")) : 0;
  const end = Math.min(start + 2, nodes.length);
  const endCursor = end > start ? `cursor:${end}` : null;
  return { pageInfo: { hasNextPage: end < nodes.length, endCursor }, nodes: nodes.slice(start, end) };
}

export function answerQuery({ owner, name, number, ...after }: Record<string, any>): unknown {
  if (`${owner}/${name}#${number}` === "owner/repository#12")
    return { data: { repository: { ...thisRepository, issueOrPullRequest: fake.closes } } };
  if (`${owner}/${name}#${number}` !== "owner/repository#7")
    return { data: { repository: null }, errors: [{ type: "NOT_FOUND" }] };
  const issueOrPullRequest = {
    ...fake.told,
    labels: { nodes: fake.ticket.labels.map((name) => ({ name })) },
    userContentEdits: cut(fake.told.userContentEdits, after.editsAfter),
    timelineItems: cut(fake.told.timelineItems, after.eventsAfter),
    comments: cut(fake.told.comments, after.commentsAfter),
  };
  return { data: { repository: { id: "R_this", issueOrPullRequest } } };
}

export function answer(request: string, authorization: string | undefined, text: string): [number, unknown] {
  if (authorization !== "Bearer app-token") return [401, { message: "Bad credentials" }];
  const call = request.replace("/repos/owner/repository/issues/7", "");
  if (fake.broken.includes(call)) return [500, { message: "Server Error" }];
  if (call === "POST /graphql" && text.includes("markPullRequestReadyForReview")) {
    fake.posted.ready.push(JSON.parse(text).variables.id);
    return [200, fake.spoil({ data: {} })];
  }
  if (call === "POST /graphql") return [200, fake.spoil(answerQuery(JSON.parse(text).variables))];
  if (call.startsWith("GET /repos/owner/repository/compare/"))
    return call.endsWith(`/${fake.startCommit}...${fake.headCommit}`) ? [200, { files: fake.changedFiles }] : [404, {}];
  if (call === "POST /repos/owner/repository/pulls/7/reviews") {
    const review = JSON.parse(text);
    if (review.comments?.length > 0 && !fake.takesComments) return [422, { message: "Unprocessable Entity" }];
    fake.posted.reviews.push(review);
    return [200, {}];
  }
  if (call === "POST /repos/owner/repository/pulls") {
    fake.posted.pullRequests.push(JSON.parse(text));
    return [201, {}];
  }
  const branch = call.split("GET /repos/owner/repository/git/ref/heads/")[1];
  if (branch) {
    const remote = join(fake.folder, "owner", "repository.git");
    const sha = fake.outdatedTip ?? anyGit(remote, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`);
    fake.outdatedTip = undefined;
    return sha ? [200, { object: { sha } }] : [404, { message: "Not Found" }];
  }
  if (call === "GET /labels?per_page=100") return [200, fake.ticket.labels.map((name) => ({ name }))];
  if (call === "POST /labels") {
    fake.ticket.labels.push(...JSON.parse(text).labels);
    return [200, []];
  }
  if (call === "POST /comments") {
    fake.ticket.comments.push(JSON.parse(text).body);
    return [201, {}];
  }
  const label = fake.ticket.labels.find((name) => call === `DELETE /labels/${encodeURIComponent(name)}`);
  if (!label) return [404, { message: "Label does not exist" }];
  fake.ticket.labels = fake.ticket.labels.filter((name) => name !== label);
  return [200, []];
}

export type Ended = { exitCode: number; output: string; log: string; errors: string };

/** What the agent's job handed over: an answer, unless it is undefined, and a commit that adds an empty file. */
export function handOver(answer?: string, path?: string): void {
  const results = join(fake.folder, "results");
  mkdirSync(results);
  if (answer !== undefined) writeFileSync(join(results, "answer.json"), answer);
  if (path === undefined) return;

  const checkout = join(fake.folder, "checkout");
  const workspace = join(fake.folder, "workspace");
  const git = (where: string, ...args: string[]) => execFileSync("git", args, { cwd: where, encoding: "utf8" });
  git(fake.folder, "init", "--quiet", checkout);
  const author = ["-c", "user.name=Someone", "-c", "user.email=someone@example.test"];
  git(checkout, ...author, "commit", "--quiet", "--allow-empty", "--message", "The starting commit");
  prepareWorkspace(checkout, workspace);
  mkdirSync(dirname(join(workspace, path)), { recursive: true });
  writeFileSync(join(workspace, path), "");
  git(workspace, "add", "--all");
  git(workspace, "commit", "--quiet", "--message", "Add a file");
  bundleCommits(workspace, checkout, join(results, "commits.bundle"), []);
  fake.startCommit = git(checkout, "rev-parse", "HEAD").trim();
}

export const done = JSON.stringify({ outcome: "done", summary: "Added a file." });

export function run(stage: string, agentResult = "success", changes: Record<string, string> = {}): Promise<Ended> {
  const outputFile = join(fake.folder, "output");
  writeFileSync(outputFile, "");
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot, // Windows needs it to open a socket.
    AGENT_RESULT: agentResult,
    APP_SLUG: "factory-app",
    APP_TOKEN: "app-token",
    CHECKOUT: join(fake.folder, "checkout"),
    FACTORY_APP_ID: "369840361",
    FACTORY_TRUSTED_IDS: "4105189",
    INPUT_DIR: join(fake.folder, "input"),
    ISSUE_NUMBER: "7",
    RESULTS_DIR: join(fake.folder, "results"),
    GITHUB_API_URL: fake.address,
    GITHUB_GRAPHQL_URL: `${fake.address}/graphql`,
    GITHUB_OUTPUT: outputFile,
    GITHUB_REPOSITORY: "owner/repository",
    GITHUB_RUN_ID: "42",
    GITHUB_SERVER_URL: "https://github.test",
    SENDER_ID: "4105189",
    START_COMMIT: fake.startCommit,
    TASK: "tracer",
    ...changes,
  };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [join(import.meta.dirname, "run.ts"), stage], { env }, (_, log, errors) =>
      resolve({ exitCode: child.exitCode ?? -1, output: readFileSync(outputFile, "utf8"), log, errors }),
    );
  });
}

/** The files for the agent step, or none when the claim was refused. */
export function input(): Record<string, string> {
  const from = join(fake.folder, "input");
  if (!existsSync(from)) return {};
  return Object.fromEntries(readdirSync(from).map((name) => [name, readFileSync(join(from, name), "utf8")]));
}
