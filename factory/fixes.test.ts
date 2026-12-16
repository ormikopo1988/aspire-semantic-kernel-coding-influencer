// The seam for the review's small fixes: which commits may go onto which PR, under what text, and what happens when
// they cannot.
import { expect, test } from "vitest";
import type { Commit, Hunk } from "./commits.ts";
import { type Action, decide, type Item, type Snapshot } from "./decide.ts";

const owner = 4105189;
const app = 369840361;
const head = "c".repeat(40);
const standards = "# Standards\n\nNo text is written twice.\n";

const id = (number: number) => String(number).repeat(40);
/** New lines in the place of old ones, as git writes it: 3,1 to 3,2 makes two lines out of line 3. */
const hunk = (from: number, lines: number, newFrom: number, newLines: number): Hunk => ({ from, lines, newFrom, newLines });
/** A commit on the one before it. */
const commit = (number: number, hunks: Hunk[] | undefined, path = "src/a.ts"): Commit => ({
  id: id(number),
  parents: [number === 1 ? head : id(number - 1)],
  changes: [{ path, mode: "100644", hunks }],
});
const finding = (line: number, fix?: unknown) => ({ section: "standards", file: "src/a.ts", line, text: `Line ${line} is wrong.`, fix });
const answer = (...findings: object[]) => ({ verdict: "findings", summary: "It is wrong.", findings, missingRules: [] });

type Publish = Extract<Snapshot, { stage: "publish"; task: "review" }>;
const pullRequest: Publish["pullRequest"] = {
  id: "PR_1",
  isDraft: true,
  base: "b".repeat(40),
  head,
  branch: "agent/issue-5-41",
  tickets: [5],
  openedByFactory: true,
  failedTries: 0,
};

/** The decision after a review of the factory's own PR, which changed the lines 3 and 4 of a file, and fixed line 3. */
function publish(changes: Partial<Publish> = {}): Action[] {
  return decide({
    stage: "publish",
    task: "review",
    runUrl: "https://example.test/runs/42",
    runId: "42",
    number: 7,
    agentSucceeded: true,
    answer: answer(finding(3, 1), finding(4)),
    pullRequest,
    commits: [commit(1, [hunk(3, 1, 3, 1)])],
    lintSettingsAreMerged: false,
    standards,
    toolOutputs: [standards],
    changedLines: new Map([["src/a.ts", [3, 4]]]),
    ...changes,
  });
}

const kinds = (actions: Action[]) => actions.map(({ kind }) => kind);
const find = <K extends Action["kind"]>(actions: Action[], kind: K) =>
  actions.find((action): action is Extract<Action, { kind: K }> => action.kind === kind)!;
const pushes = (changes: Partial<Publish>) => kinds(publish(changes)).includes("push");

test("the claim tells which branch a PR has, and that only the App's own PR is the factory's", () => {
  const claimed = (author: number) => {
    const { openedByFactory, failedTries, ...facts } = pullRequest;
    const item: Item = {
      ...{ author, editors: [], historyIsWhole: true, body: "", title: "", comments: [], fromAnotherRepository: false },
      labels: ["agent:review"],
      labelled: [{ label: "agent:review", by: owner }],
      pullRequest: { ...facts, toDefaultBranch: true },
    };
    return find(decide({ stage: "claim", task: "review", item, trust: { owners: [owner], app } }), "claim").pullRequest;
  };
  expect(claimed(app)).toMatchObject({ openedByFactory: true, branch: "agent/issue-5-41" });
  expect(claimed(owner)).toMatchObject({ openedByFactory: false });
});

test("a fix goes onto the branch of the factory's PR, and then the verdict says so and the draft becomes ready", () => {
  const actions = publish();
  expect(kinds(actions)).toEqual(["release", "push"]);
  const push = find(actions, "push");
  expect(push).toMatchObject({ branch: "agent/issue-5-41", isNew: false, start: head, commits: [{ id: id(1) }] });
  expect(kinds(push.ifPushed)).toEqual(["review", "markReady"]);
  const { body, comments, bodyWithoutComments } = find(push.ifPushed, "review");
  expect(body).toContain("**Verdict: 2 findings, 1 of them fixed**");
  expect(comments.map(({ body }) => body)).toEqual([
    "**Standards**\n\n> Line 3 is wrong.\n\nFixed by the commit `Review fix 1 of 1` on this branch.",
    "**Standards**\n\n> Line 4 is wrong.",
  ]);
  expect(bodyWithoutComments).toContain("Line 3 is wrong.\n\nFixed by the commit `Review fix 1 of 1` on this branch.");
});

test("when the branch moved, the fixes go into a draft PR of their own, and the PR is blocked and stays a draft", () => {
  const { ifNot } = find(publish(), "push");
  expect(kinds(ifNot)).toEqual(["push", "addLabel", "comment", "review"]);
  const fallback = find(ifNot, "push");
  expect(fallback).toMatchObject({ branch: "agent/review-7-42", isNew: true, start: head, commits: [{ id: id(1) }] });
  expect(fallback.ifPushed).toEqual([
    {
      kind: "openDraftPr",
      branch: "agent/review-7-42",
      base: "agent/issue-5-41",
      title: "Small corrections from the review of #7",
      body: expect.stringContaining("https://example.test/runs/42"),
    },
  ]);
  expect(fallback.ifNot).toEqual([]);
  expect(find(ifNot, "addLabel").label).toBe("agent:blocked");
  expect(find(ifNot, "comment").body).toMatch(/^<!-- factory:status -->\n[^]*`agent\/review-7-42`[^]*`agent:review`/);
  expect(find(ifNot, "comment").body).not.toContain("factory:failed-try");
  expect(find(ifNot, "review").comments[0]?.body).toContain("in the draft PR from `agent/review-7-42`");
});

test("nothing is pushed to a PR the owner opened, and its verdict claims no fix", () => {
  const actions = publish({ pullRequest: { ...pullRequest, openedByFactory: false } });
  expect(kinds(actions)).toEqual(["release", "review", "markReady"]);
  expect(JSON.stringify(actions)).not.toMatch(/fixed/i);
});

test("a fix that was announced without a commit is an ordinary finding", () => {
  const actions = publish({ commits: [] });
  expect(kinds(actions)).toEqual(["release", "review", "markReady"]);
  expect(JSON.stringify(actions)).not.toMatch(/fixed/i);
});

test("nothing is pushed when the run failed or gave no verdict", () => {
  for (const changes of [{ agentSucceeded: false }, { toolOutputs: [] }, { answer: undefined }])
    expect(kinds(publish(changes))).toEqual(["release", "addLabel", "comment"]);
});

/** A refusal costs the fixes and not the verdict, whose findings then stand as they are. */
function refusal(changes: Partial<Publish>): string {
  const actions = publish(changes);
  expect(kinds(actions)).toEqual(["release", "review", "markReady"]);
  const { body, comments } = find(actions, "review");
  expect(body).toContain("**Verdict: 2 findings**");
  expect(JSON.stringify(comments)).not.toContain("Fixed by");
  return body.split("### Refused fixes")[1]!;
}

test("fixes are refused on a closed path, also when the PR changed that path", () => {
  const path = "docs/standards.md";
  const changedLines = new Map([[path, [3]]]);
  const body = refusal({ commits: [commit(1, [hunk(3, 1, 3, 1)], path)], changedLines });
  expect(body).toContain("They touch a path that no run may change.");
  expect(body).toContain(`> "${path}" in commit 1111111`);
});

test("fixes are refused when they cannot be read, or do not start at the commit that was reviewed", () => {
  expect(refusal({ commits: "unreadable" })).toContain("could not be read");
  expect(refusal({ commits: [{ ...commit(1, [hunk(3, 1, 3, 1)]), parents: [id(9)] }] })).toContain("in one line");
});

test.for<[string, Hunk[] | undefined, string?]>([
  ["a line before the PR's", [hunk(2, 1, 2, 1)]],
  ["one of the PR's lines together with the next", [hunk(4, 2, 4, 2)]],
  ["a second place beside a good one", [hunk(3, 1, 3, 1), hunk(9, 1, 9, 1)]],
  ["the place between two lines that the PR left alone", [hunk(5, 0, 6, 1)]],
  ["a file the PR did not change", [hunk(3, 1, 3, 1)], "src/b.ts"],
  ["a new file", [hunk(0, 0, 1, 2)], "src/b.ts"],
  ["no line at all, as a change of the file's mode does", []],
  ["lines that nobody could tell", undefined],
])("a fix is refused that changes %s", ([, hunks, path]) => {
  expect(refusal({ commits: [commit(1, hunks, path)] })).toContain("outside the lines that this PR changed");
});

test.for<[string, Hunk[]]>([
  ["takes the PR's lines out", [hunk(3, 2, 2, 0)]],
  ["makes more lines of one", [hunk(3, 1, 3, 4)]],
  ["adds a line right before the PR's", [hunk(2, 0, 3, 1)]],
  ["adds a line right after the PR's", [hunk(4, 0, 5, 1)]],
])("a fix passes that %s", ([, hunks]) => {
  expect(pushes({ commits: [commit(1, hunks)] })).toBe(true);
});

test("a later fix is judged by where the earlier ones left the PR's lines", () => {
  const both = answer(finding(3, 1), finding(4, 2));
  const second = (first: Hunk, line: number) =>
    pushes({ answer: both, commits: [commit(1, [first]), commit(2, [hunk(line, 1, line, 1)])] });
  // Line 3 becomes three lines, so line 4 is line 6 now.
  expect([2, 3, 5, 6, 7].map((line) => second(hunk(3, 1, 3, 3), line))).toEqual([false, true, true, true, false]);
  // Line 3 is gone, so line 4 is line 3 now.
  expect([2, 3, 4].map((line) => second(hunk(3, 1, 2, 0), line))).toEqual([false, true, false]);
});

test.for<[string, (number | undefined)[]]>([
  ["no finding", [undefined, undefined]],
  ["two findings", [1, 1]],
  ["a finding while another names a commit that is not there", [1, 2]],
])("a commit that belongs to %s is refused", ([, fixes]) => {
  expect(refusal({ answer: answer(finding(3, fixes[0]), finding(4, fixes[1])) })).toContain("one commit for one finding");
});

test("a commit that changes nothing is refused", () => {
  expect(refusal({ commits: [{ ...commit(1, []), changes: [] }] })).toContain("One of the commits changes nothing");
});

test("the commits are pushed under the factory's own text, with nothing of the agent's in it", () => {
  const both = answer(finding(3, 1), finding(4, 2));
  const commits = [commit(1, [hunk(3, 1, 3, 1)]), commit(2, [hunk(4, 1, 4, 1)])];
  expect(find(publish({ answer: both, commits }), "push").commits).toEqual([
    { id: id(1), message: "Review fix 1 of 2\n\nThe run that made it: https://example.test/runs/42\n" },
    { id: id(2), message: "Review fix 2 of 2\n\nThe run that made it: https://example.test/runs/42\n" },
  ]);
});

test.for([0, -1, 1.5, "1"])("an answer whose fix is %j gives no verdict", (fix) => {
  expect(kinds(publish({ answer: answer(finding(3, fix)) }))).toEqual(["release", "addLabel", "comment"]);
});
