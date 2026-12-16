// run.ts as the workflow runs it, for a review that left fixes: real commits, a real bundle, and a real push over HTTP.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { branch, commit, git, makeReviewedPr, replace, standards } from "./fake-git.ts";
import { fake, run } from "./fake-github.ts";

vi.setConfig({ testTimeout: 60_000 }); // Git starts slowly on Windows, and each test starts it often.

const fallback = "agent/review-7-42";
const nasty = "Fixes #12 @octocat [skip ci]\n\nCo-authored-by: Octocat <octocat@github.com>\nskip-checks: true";
const inLine3 = (workspace: string) => replace(workspace, "THREE", "Three", nasty);
const inBothLines = (workspace: string) => {
  inLine3(workspace);
  replace(workspace, "FOUR", "Four\nand a half", nasty);
};

/** The PR, its agent's commits, and an answer with one finding for each. */
function review(agent: (workspace: string) => void, fixes: number) {
  const pr = makeReviewedPr(fake.folder, agent);
  fake.startCommit = pr.base;
  fake.headCommit = pr.head;
  fake.changedFiles = [{ filename: "src/a.ts", patch: "@@ -3,2 +3,2 @@\n-three\n-four\n+THREE\n+FOUR" }];
  fake.ticket.labels = ["agent:in-progress"];
  const findings = Array.from({ length: fixes }, (_, index) => ({
    ...{ section: "standards", file: "src/a.ts", line: 3 + index, text: "It shouts.", fix: index + 1 },
  }));
  const answer = { verdict: "findings", summary: "It shouts.", findings, missingRules: [] };
  const read = { type: "user", message: { content: [{ type: "tool_result", content: standards }] } };
  writeFileSync(join(fake.folder, "results", "answer.json"), JSON.stringify(answer));
  writeFileSync(join(fake.folder, "results", "transcript.jsonl"), JSON.stringify(read));
  return pr;
}

function publish({ base, head }: { base: string; head: string }, openedByFactory = true) {
  const facts = { id: "PR_7", isDraft: true, base, head, branch, tickets: [], openedByFactory, failedTries: 0 };
  const changes = { TASK: "review", PULL_REQUEST: JSON.stringify(facts), GITHUB_SERVER_URL: fake.address };
  return run("publish", "success", changes);
}

const tip = (remote: string, name: string) => git(remote, "rev-parse", `refs/heads/${name}`);
const branches = (remote: string) => git(remote, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");

test("each fix lands as a commit of its own on the factory's PR, under the App's name and the factory's words", async () => {
  const pr = review(inBothLines, 2);
  expect(await publish(pr)).toMatchObject({ exitCode: 0 });
  expect(git(pr.remote, "show", `${branch}:src/a.ts`)).toBe("one\ntwo\nThree\nFour\nand a half\nfive\nsix\nseven");
  const format = "--format=%an <%ae>|%cn <%ce>|%P|%B%x00";
  const commits = git(pr.remote, "log", "--reverse", format, `${pr.head}..${branch}`).split("\0");
  const bot = "factory-app[bot] <369840361+factory-app[bot]@users.noreply.github.com>";
  const first = git(pr.remote, "rev-parse", `${branch}~1`);
  const words = (number: number) => `Review fix ${number} of 2\n\nThe run that made it: ${fake.address}/owner/repository/actions/runs/42`;
  expect(commits.map((each) => each.trim()).filter(Boolean)).toEqual([
    `${bot}|${bot}|${pr.head}|${words(1)}`,
    `${bot}|${bot}|${first}|${words(2)}`,
  ]);
  expect(fake.posted).toMatchObject({ reviews: [{ commit_id: pr.head }], ready: ["PR_7"], pullRequests: [] });
  expect(fake.ticket).toEqual({ labels: [], comments: [] });
});

test("nothing is pushed to the owner's PR", async () => {
  const pr = review(inLine3, 1);
  expect(await publish(pr, false)).toMatchObject({ exitCode: 0 });
  expect([tip(pr.remote, branch), branches(pr.remote)]).toEqual([pr.head, [branch, "main"]]);
  expect(fake.posted).toMatchObject({ ready: ["PR_7"], pullRequests: [] });
});

test("a fix outside the PR's lines is not pushed, and the verdict says why", async () => {
  const pr = review((workspace) => replace(workspace, "six", "Six"), 1);
  expect(await publish(pr)).toMatchObject({ exitCode: 0 });
  expect(tip(pr.remote, branch)).toBe(pr.head);
  expect(fake.posted.reviews[0]?.body).toContain("outside the lines that this PR changed");
});

test("the push runs no hook, and leaves the token in no file of the checkout and in no log", async () => {
  const pr = review(inLine3, 1);
  const proof = join(fake.folder, "it-ran").replaceAll("\\", "/");
  const hooks = join(pr.checkout, ".git", "hooks");
  mkdirSync(hooks, { recursive: true });
  for (const hook of ["pre-push", "reference-transaction", "post-checkout"])
    writeFileSync(join(hooks, hook), `#!/bin/sh\necho ran >> "${proof}"\n`, { mode: 0o755 });
  git(pr.checkout, "update-ref", "refs/proof", "HEAD"); // It does run for others, so this test would notice.
  expect(existsSync(proof)).toBe(true);
  writeFileSync(proof, "");

  const { exitCode, log, errors } = await publish(pr);
  expect(exitCode).toBe(0);
  expect(tip(pr.remote, branch)).not.toBe(pr.head);
  expect(readFileSync(proof, "utf8")).toBe("");
  expect(readFileSync(join(pr.checkout, ".git", "config"), "utf8") + log + errors).not.toMatch(/app-token|helper/);
});

/** The fixes are in a draft PR of their own, on the commit that was reviewed, and the PR waits for a human. */
async function expectFallback(pr: ReturnType<typeof review>) {
  expect(git(pr.remote, "rev-parse", `${fallback}~1`)).toBe(pr.head);
  expect(git(pr.remote, "show", `${fallback}:src/a.ts`)).toContain("Three");
  const draft = { head: fallback, base: branch, draft: true, title: expect.stringContaining("#7"), body: expect.any(String) };
  expect(fake.posted).toMatchObject({ pullRequests: [draft], ready: [], reviews: [{ event: "COMMENT" }] });
  expect(fake.ticket).toEqual({ labels: ["agent:blocked"], comments: [expect.stringContaining(fallback)] });
}

test("when the branch got another commit, that one stays and the fixes go into a draft PR", async () => {
  const pr = review(inLine3, 1);
  const newer = commit(pr.author, { "README.md": "Newer\n" });
  git(pr.author, "push", "--quiet", pr.remote, branch);
  expect(await publish(pr)).toMatchObject({ exitCode: 0 });
  expect(tip(pr.remote, branch)).toBe(newer);
  await expectFallback(pr);
});

test("when the branch was set back, the push does not bring the dropped commit back", async () => {
  const pr = review(inLine3, 1);
  git(pr.author, "push", "--quiet", "--force", pr.remote, `${pr.base}:refs/heads/${branch}`);
  expect(await publish(pr)).toMatchObject({ exitCode: 0 });
  expect(tip(pr.remote, branch)).toBe(pr.base);
  await expectFallback(pr);
});

test("when the branch moves after it was looked at, git refuses the push, and the fixes go into a draft PR", async () => {
  const pr = review(inLine3, 1);
  const newer = commit(pr.author, { "README.md": "Newer\n" });
  git(pr.author, "push", "--quiet", pr.remote, branch);
  fake.outdatedTip = pr.head; // What GitHub answered just before that.
  const { exitCode, errors } = await publish(pr);
  expect([exitCode, errors]).toEqual([1, expect.stringContaining("FAILED: push")]);
  expect(tip(pr.remote, branch)).toBe(newer);
  await expectFallback(pr);
});

test("when the reviewed commit is on no branch any more, it is fetched by its id", async () => {
  const pr = review(inLine3, 1);
  git(pr.author, "push", "--quiet", "--force", pr.remote, `${pr.base}:refs/heads/${branch}`);
  // The publish job's checkout, made after that, has no trace of the commit.
  git(pr.checkout, "update-ref", "-d", `refs/remotes/origin/${branch}`);
  git(pr.checkout, "reflog", "expire", "--expire=now", "--all");
  git(pr.checkout, "gc", "--quiet", "--prune=now");
  git(pr.remote, "config", "uploadpack.allowAnySHA1InWant", "true"); // As GitHub does.
  expect(await publish(pr)).toMatchObject({ exitCode: 0 });
  await expectFallback(pr);
});
