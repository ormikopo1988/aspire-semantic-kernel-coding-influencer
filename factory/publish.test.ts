// The seam after the agent: what happens to its answer and its commits, and to the claim.
import { expect, test } from "vitest";
import { type Commit, refuseCommits, type Handover } from "./commits.ts";
import { type Action, decide, type Snapshot } from "./decide.ts";

const start = "a".repeat(40);
const id = (number: number) => String(number).repeat(40);

/** A commit on the one before it, which leaves an ordinary file at each of these paths. */
const commit = (number: number, ...paths: string[]): Commit => ({
  id: id(number),
  parents: [number === 1 ? start : id(number - 1)],
  changes: paths.map((path) => ({ path, mode: "100644" })),
});

type Publish = Extract<Snapshot, Handover>;

/** The decision after a run that ended well, except for what a test changes. */
function publish(changes: Partial<Publish> = {}): Action[] {
  return decide({
    stage: "publish",
    task: "tracer",
    runUrl: "https://example.test/runs/1",
    agentSucceeded: true,
    answer: { outcome: "done", summary: "Corrected the typo." },
    start,
    commits: [],
    lintSettingsAreMerged: false,
    ...changes,
  });
}

/** What every run does that did not end well: the comment holds each of the reasons. */
const blocked = (...reasons: string[]): Action[] => {
  const each = reasons.map((reason) => `(?=[^]*${reason.replace(/[^\w ]/g, "\\$&")})`);
  return [
    { kind: "release" },
    { kind: "addLabel", label: "agent:blocked" },
    { kind: "comment", body: expect.stringMatching(new RegExp(`^${each.join("")}`)) },
  ];
};
const refused = (...reasons: string[]) => blocked("The factory refused the agent's commits", ...reasons);

const accepts = (commits: Commit[], changes: Partial<Publish> = {}) =>
  !publish({ commits, ...changes }).some((action) => action.kind === "addLabel");

test("releases the claim and says what the agent did when the run succeeded", () => {
  expect(publish({ commits: [commit(1, "README.md"), commit(2, "src/ChatApp.WebApi/Program.cs")] })).toEqual([
    { kind: "release" },
    {
      kind: "comment",
      body:
        "<!-- factory:status -->\nThe tracer claimed this ticket and released it again. " +
        "Commits that passed the checks: 2. The tracer pushes none. " +
        "[Open the run](https://example.test/runs/1)\n\nFrom the agent:\n\n> Corrected the typo.",
    },
  ]);
});

test("releases the claim when the run failed, blocks the ticket and says which label to put back", () => {
  // What a run that failed left behind does not count.
  expect(publish({ agentSucceeded: false })).toEqual([
    { kind: "release" },
    { kind: "addLabel", label: "agent:blocked" },
    {
      kind: "comment",
      body: "<!-- factory:status -->\nThe tracer's run did not succeed. The claim on this ticket is released. To try again, put the label `agent:tracer` back. [Open the run](https://example.test/runs/1)",
    },
  ]);
});

test("blocks the ticket with the agent's reason when the agent could not do the work", () => {
  expect(publish({ answer: { outcome: "blocked", summary: "There is no README." } })).toEqual(
    blocked("The agent could not do it", "`agent:tracer` back", "> There is no README."),
  );
});

test.for<[string, unknown]>([
  ["is missing", undefined],
  ["is null", null],
  ["has an outcome that is not on the list", { outcome: "approved", summary: "Done." }],
  ["has no summary", { outcome: "done" }],
  ["has a summary that is no text", { outcome: "done", summary: { text: "Done." } }],
])("blocks the ticket when the answer %s", ([, answer]) => {
  expect(publish({ answer })).toEqual(blocked("The agent's answer does not have the required form"));
});

test("refuses commits that could not be read", () => {
  expect(publish({ commits: "unreadable" })).toEqual(refused("could not be read on top of the starting commit"));
});

test.for<[string, Commit[]]>([
  ["start from another commit", [{ ...commit(1, "README.md"), parents: [id(9)] }]],
  ["have no parent", [{ ...commit(1, "README.md"), parents: [] }]],
  ["merge another commit with the starting commit", [{ ...commit(1, "README.md"), parents: [start, id(9)] }]],
  ["split into two lines", [commit(1, "README.md"), { ...commit(2, "README.md"), parents: [start] }]],
])("refuses commits that %s", ([, commits]) => {
  expect(publish({ commits })).toEqual(refused("do not build on the starting commit in one line"));
});

test.for([
  ".github/workflows/tracer.yml",
  ".github/CODEOWNERS",
  "factory/decide.ts",
  ".claude/settings.json",
  "docs/factory/spec.md",
  "infra/main.bicep",
  "azure.yaml",
  ".gitleaksignore",
  ".gitleaks.toml",
  "src/Directory.Build.props",
  "Directory.Build.targets",
  "src/ChatApp.WebApi/directory.build.rsp",
  "src/Directory.Solution.props",
  "NuGet.config",
  "src/ChatApp.WebApi/nuget.config",
  "src/CLAUDE.md",
  "src/ChatApp.Client/claude.md",
  "src/ChatApp.Client/.claude/settings.json",
  "src/ChatApp.AppHost/Program.cs",
  "CLAUDE.md",
  "docs/standards.md",
])("refuses a commit that touches %s", (path) => {
  expect(publish({ commits: [commit(1, "README.md"), commit(2, "README.md", path)] })).toEqual(
    refused("no run may change", `> "${path}" in commit 2222222`),
  );
});

test("refuses a file that was moved out of a closed path", () => {
  // Git reports a move as the old path gone and the new path there.
  const moved = { ...commit(1, "docs/decide.ts"), changes: [{ path: "factory/decide.ts", mode: "000000" }] };
  expect(publish({ commits: [moved] })).toEqual(refused("no run may change", "factory/decide.ts"));
});

test("refuses all commits for one that a later commit undoes", () => {
  expect(accepts([commit(1, "factory/decide.ts"), commit(2, "README.md")])).toBe(false);
});

test.for(["factory", ".github", "src/ChatApp.AppHost", "azure.yaml/a", "src/ChatApp.AppHost/ChatApp.AppHost.csproj/a"])(
  "refuses %s, which takes the place of a closed folder or file",
  (path) => expect(accepts([commit(1, path)])).toBe(false),
);

test.for([
  "README.md",
  "docs/factory.md",
  "docs/agents/domain.md",
  "docs/CLAUDE.md.txt",
  "docs/Directory.Builds.md",
  "docs/nuget.config.md",
  "src/infra/main.ts",
  "src/ChatApp.AppHost.Tests/Test.cs",
  "src/ChatApp.AppHost/ChatApp.AppHost.csproj",
  "src/ChatApp.Client/src/pages/[id]/$name.tsx",
  "Empowering .NET Applications with Semantic Kernel and Azure OpenAI.pdf",
])("accepts a commit that touches %s", (path) => {
  expect(accepts([commit(1, path)])).toBe(true);
});

test("closes the frontend's lint settings once they are merged", () => {
  const commits = [commit(1, "src/ChatApp.Client/eslint.config.js")];
  expect(accepts(commits)).toBe(true);
  expect(publish({ commits, lintSettingsAreMerged: true })).toEqual(refused("no run may change", "eslint.config.js"));
});

test("opens the steering and standards files to retro, and to no other task", () => {
  const tasks = ["tracer", "review", "implement", "retro"] as const;
  const opensTo = (path: string) => {
    const handover = { start, commits: [commit(1, path)], lintSettingsAreMerged: false };
    return tasks.filter((task) => !refuseCommits(handover, task));
  };
  for (const path of ["CLAUDE.md", "docs/standards.md"]) expect(opensTo(path)).toEqual(["retro"]);
  for (const path of ["factory/decide.ts", "src/CLAUDE.md", "src/docs/CLAUDE.md/a"])
    expect(opensTo(path)).toEqual([]);
});

test.for(["Factory/decide.ts", ".GITHUB/workflows/a.yml", "claude.md", "src/chatapp.apphost/ChatApp.AppHost.csproj"])(
  "refuses %s, which Windows and macOS take for a closed path",
  (path) => expect(publish({ commits: [commit(1, path)] })).toEqual(refused("no run may change", path)),
);

test.for<[string, string]>([
  ["a letter that some systems take for another", "ſrc/a.ts"],
  ["a character that macOS ignores", ".git‍hub/workflows/a.yml"],
  ["bytes that are no text", "docs/�.md"],
  ["a short name of Windows", "FACTOR~1/decide.ts"],
  ["a backslash", "factory\\decide.ts"],
  ["a stream of Windows", "factory::$INDEX_ALLOCATION/decide.ts"],
  ["a dot that Windows drops", "factory./decide.ts"],
  ["a space that Windows drops", "factory /decide.ts"],
  ["a line break", "docs/a\n::add-mask::b"],
  ["an empty part", "docs//a.md"],
  ["a step to the same folder", "./factory/decide.ts"],
  ["a step up", "docs/../factory/decide.ts"],
  ["git's own folder", "src/.git/config"],
  ["git's own folder in capitals", "src/.GIT/hooks/pre-commit"],
])("refuses a path with %s", ([, path]) => {
  expect(publish({ commits: [commit(1, path)] })).toEqual(refused("a name that not every system reads the same way"));
});

test.for([
  ["symbolic link", "120000"],
  ["submodule", "160000"],
])("refuses a commit that adds a %s, and accepts one that takes it out", ([, mode]) => {
  const leaves = (mode: string) => [{ ...commit(1), changes: [{ path: "docs/link", mode }] }];
  expect(publish({ commits: leaves(mode!) })).toEqual(refused("a link or a submodule", "docs/link"));
  expect(accepts(leaves("000000"))).toBe(true);
});

/** What the comment shows of a summary that the agent wrote. */
function posted(summary: string): string {
  const comment = publish({ answer: { outcome: "done", summary } }).find((action) => action.kind === "comment")!;
  return comment.body.split("From the agent:\n\n")[1]!;
}

test("takes HTML comments out of the agent's text, also one that has no end or is put together from two", () => {
  expect(posted("a<!-- factory:status -->b")).toBe("> ab");
  expect(posted("a<!-- over\ntwo lines -->b")).toBe("> ab");
  expect(posted("a<!-- no end")).toBe("> a");
  expect(posted("a<!<!-- -->-- hidden -->b")).toBe("> a&lt;!-- hidden -->b");
  expect(posted("a<!hidden>b<?hidden?>c")).toBe("> a&lt;!hidden>b&lt;?hidden?>c");
});

// A character of no width stops GitHub from reading a word as a mention or as a keyword.
test("breaks mentions in the agent's text, also one written as an HTML entity", () => {
  expect(posted("Ask @octocat, @org/team or `@user`.")).toBe(
    "> Ask @​octocat, @​org/team or `@​user`.",
  );
  expect(posted("&#64;octocat &commat;octocat")).toBe("> &amp;#64;octocat &amp;commat;octocat");
});

test("breaks every closing keyword in the agent's text, and no other word", () => {
  const keywords = ["close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved"];
  for (const keyword of [...keywords, "CLOSES", "_Fixes_"]) {
    const shown = posted(`${keyword} #1`);
    expect(shown).not.toContain(keyword);
    expect(shown.replaceAll("​", "")).toBe(`> ${keyword} #1`);
  }
  expect(posted("The prefix of a closet is enclosed.")).toBe("> The prefix of a closet is enclosed.");
});

test("keeps the agent's text apart from the factory's, and short", () => {
  expect(posted("a\nb\r\nc\rd")).toBe("> a\n> b\n> c\n> d");
  expect(posted("a".repeat(5000))).toBe(`> ${"a".repeat(2000)} [cut off]`);
});

test("cleans the agent's reason for giving up and a path it chose in the same way", () => {
  for (const [, , comment] of [
    publish({ answer: { outcome: "blocked", summary: "@octocat fixes it <!-- a -->" } }),
    publish({ commits: [commit(1, "factory/@octocat fixes it <!-- a -->")] }),
  ])
    expect(comment).toEqual({ kind: "comment", body: expect.stringMatching(/@​octocat f​ixes it ["]?/) });
});
