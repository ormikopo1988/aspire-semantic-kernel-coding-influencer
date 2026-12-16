// run.ts as the workflow runs it, for the review of a PR.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type Ended, fake, input, labeled, list, owner, pr, run, thisRepository } from "./fake-github.ts";

/** Makes the item a draft PR of the owner, labelled for review, which closes ticket #12. */
function labelForReview(): void {
  const tickets = [{ number: 12, repository: thisRepository }, { number: 3, repository: { id: "R_other" } }];
  fake.told = { ...fake.told, ...pr, closingIssuesReferences: list(tickets), timelineItems: [labeled("agent:review", owner)] };
  fake.ticket.labels = ["agent:review"];
}

test("the claim of a PR saves its text and its ticket's, and tells the later jobs what they need to know", async () => {
  labelForReview();
  const { exitCode, output } = await run("claim", "success", { TASK: "review" });
  expect(exitCode).toBe(0);
  const [claimed, pullRequest, ...rest] = output.trim().split("\n");
  expect([claimed, rest]).toEqual(["claimed=true", []]);
  expect(JSON.parse(pullRequest!.replace(/^pull-request=/, ""))).toEqual({
    id: "PR_7",
    isDraft: true,
    base: "b".repeat(40),
    head: "c".repeat(40),
    branch: "fix-typo",
    tickets: [12],
    openedByFactory: false,
    failedTries: 0,
  });
  expect(input()).toEqual({
    "pull-request.md": "# Fix the typo\n\nIt is in the README.\n",
    "ticket-12.md": "# Greet the user\n\nSay hello.\n",
  });
  expect(fake.ticket.labels).toEqual(["agent:in-progress"]);
});

test.for<[string, object]>([
  ["goes into another branch", { baseRef: { name: "develop", target: { oid: "b" } } }],
  ["goes into a branch that is gone", { baseRef: null }],
  ["closes more tickets than one page holds", { closingIssuesReferences: list([], true) }],
])("a PR that %s is refused", async ([, changes]) => {
  labelForReview();
  fake.told = { ...fake.told, ...changes };
  expect(await run("claim", "success", { TASK: "review" })).toMatchObject({ exitCode: 0, output: "" });
  expect(fake.ticket).toEqual({ labels: ["needs-a-human"], comments: [expect.stringContaining("refused this")] });
});

const standards = "# Standards\n\nNo text is written twice.\n";
const findings = [3, 12, 5].map((line) => ({ section: "standards", file: "src/a.ts", line, text: `Line ${line} is wrong.` }));
const verdict = { verdict: "findings", summary: "Three lines are wrong.", findings, missingRules: [] };

/** Adds the lines 2, 3, 11 and 12. */
const patch = [
  ...["@@ -1,3 +1,4 @@", " a", "-b", "+b2", "+c", " d"],
  ...["@@ -9,2 +10,3 @@ x", " i", "+j", "+k", "\\ No newline at end of file"],
].join("\n");
const patches = [{ filename: "src/a.ts", patch }, { filename: "image.png" }];

/** Publishes a review. The checkout is newer than the PR's base, and only the base has the standards that were read. */
function publishReview(printed = standards, files: unknown = patches): Promise<Ended> {
  fake.ticket.labels = ["agent:in-progress"];
  const results = join(fake.folder, "results");
  const checkout = join(fake.folder, "checkout");
  mkdirSync(results);
  mkdirSync(join(checkout, "docs"), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd: checkout, encoding: "utf8" });
  const commitStandards = (text: string) => {
    writeFileSync(join(checkout, "docs", "standards.md"), text);
    git("add", "--all");
    git("-c", "user.name=Someone", "-c", "user.email=someone@example.test", "commit", "--quiet", "--message", "Standards");
  };
  git("init", "--quiet");
  commitStandards(standards);
  fake.startCommit = git("rev-parse", "HEAD").trim();
  commitStandards("Newer standards\n");

  const block = { type: "tool_result", content: printed.trimEnd(), is_error: false };
  const events = [{ type: "system" }, { type: "user", message: { content: "Text" } }, { type: "user", message: { content: [block] } }];
  writeFileSync(join(results, "transcript.jsonl"), events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  writeFileSync(join(results, "answer.json"), JSON.stringify(verdict));
  fake.changedFiles = files;
  const commits = { base: fake.startCommit, head: "c".repeat(40) };
  const pullRequest = { id: "PR_7", isDraft: true, ...commits, tickets: [12], failedTries: 2 };
  return run("publish", "success", { TASK: "review", PULL_REQUEST: JSON.stringify(pullRequest) });
}

test("a verdict is posted as a review that only comments, beside the lines the PR changed, and the draft is made ready", async () => {
  expect(await publishReview()).toMatchObject({ exitCode: 0 });
  expect(fake.ticket).toEqual({ labels: [], comments: [] });
  expect(fake.posted).toEqual({ reviews: [expect.anything()], ready: ["PR_7"], pullRequests: [] });
  expect(fake.posted.reviews[0]).toMatchObject({ event: "COMMENT", commit_id: "c".repeat(40) });
  expect(fake.posted.reviews[0]?.comments).toEqual([
    { path: "src/a.ts", line: 3, side: "RIGHT", body: expect.stringContaining("Line 3 is wrong.") },
    { path: "src/a.ts", line: 12, side: "RIGHT", body: expect.stringContaining("Line 12 is wrong.") },
  ]);
  expect(fake.posted.reviews[0]?.body).toContain("Line 5 is wrong.");
});

test("a verdict whose comments GitHub refuses is posted without them, and holds every finding itself", async () => {
  fake.takesComments = false;
  expect(await publishReview()).toMatchObject({ exitCode: 0 });
  expect(fake.posted.reviews).toEqual([{ event: "COMMENT", body: expect.stringMatching(/Line 3 is[^]*Line 12 is[^]*Line 5 is/) }]);
  expect(fake.posted.ready).toEqual(["PR_7"]);
});

test("a verdict is posted whole when GitHub does not say which lines changed", async () => {
  expect(await publishReview(standards, null)).toMatchObject({ exitCode: 0 });
  expect(fake.posted.reviews).toEqual([expect.objectContaining({ comments: [], body: expect.stringContaining("Line 3 is") })]);
});

test("a draft stays a draft when its verdict could not be posted, and the claim is released", async () => {
  fake.broken = ["POST /repos/owner/repository/pulls/7/reviews"];
  const { exitCode, errors } = await publishReview();
  expect(exitCode).toBe(1);
  expect(errors).toContain("markReady was left out");
  expect(fake.posted).toMatchObject({ reviews: [], ready: [] });
  expect(fake.ticket.labels).toEqual([]);
});

test("a draft that GitHub does not make ready fails the step", async () => {
  fake.spoil = () => ({ errors: [{ message: "Resource not accessible by integration" }] });
  const { exitCode, errors } = await publishReview();
  expect(exitCode).toBe(1);
  expect(errors).toContain("Resource not accessible by integration");
});

test("a review that read the newer standards gives no verdict, and its third failed try asks for a human", async () => {
  expect(await publishReview("Newer standards\n")).toMatchObject({ exitCode: 0 });
  expect(fake.posted).toMatchObject({ reviews: [], ready: [] });
  expect(fake.ticket).toEqual({ labels: ["needs-a-human"], comments: [expect.stringContaining("in full")] });
});

test("the claim on a PR is released when nothing of a run can be read", async () => {
  fake.ticket.labels = ["agent:in-progress"];
  const pullRequest = { id: "PR_7", isDraft: true, base: "b", head: "c", tickets: [], failedTries: 0 };
  const changes = { TASK: "review", PULL_REQUEST: JSON.stringify(pullRequest) };
  for (const agentResult of ["success", "failure"])
    expect(await run("publish", agentResult, changes)).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toContain("agent:blocked");
  expect(fake.ticket.labels).not.toContain("agent:in-progress");
  expect(fake.ticket.comments).toHaveLength(2);
});
