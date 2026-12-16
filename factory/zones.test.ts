// The seam after the agent, for what implement may change in the product: only what proven tests protect.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Commit } from "./commits.ts";
import { type Action, decide, type Snapshot } from "./decide.ts";

const start = "a".repeat(40);
const id = (number: number) => String(number).repeat(40);

const plugin = "src/ChatApp.Infrastructure/Plugins/GitHubPlugin/GitHubPlugin.cs";
const pluginFactory = "src/ChatApp.Infrastructure/Factories/PluginFactory.cs";
const session = "src/ChatApp.WebApi/Agents/CreativeWriterSession.cs";
const chat = "src/ChatApp.Client/src/Chat.tsx";
const tests = "src/ChatApp.Tests/Plugins/GitHubPluginTests.cs";
const project = "src/ChatApp.WebApi/ChatApp.WebApi.csproj";

const csharpAreas = ["github-plugin", "writer-session", "writer-app", "memory-service"];

/** A zones file of the test's own, so that these tests still hold when the owner opens an area in the real one. */
function zones(...open: string[]) {
  const area = (name: string, seamFiles: string[], otherFiles: string[] = []) => [
    name,
    { state: open.includes(name) ? "open" : "tests first", seamFiles, otherFiles },
  ];
  return {
    areas: Object.fromEntries([
      area("github-plugin", [plugin, pluginFactory]),
      area("writer-session", [session]),
      area("writer-app", ["src/ChatApp.WebApi/Agents/CreativeWriterApp.cs", "src/ChatApp.WebApi/Program.cs"]),
      area("memory-service", ["src/ChatApp.KernelMemory/Services/MemoryService.cs"]),
      area("chat-ui", [], [chat]),
    ]),
  };
}

type Publish = Extract<Snapshot, { stage: "publish" }>;

/** The decision after an implement run with a commit for each of these paths, for a ticket with these labels. */
function implement(paths: string[], labels: string[] = [], changes: Partial<Publish> = {}): Action[] {
  const commits = paths.map((path, index): Commit => {
    const parents = [index === 0 ? start : id(index)];
    return { id: id(index + 1), parents, changes: [{ path, mode: "100644" }] };
  });
  return decide({
    stage: "publish",
    task: "implement",
    runUrl: "https://example.test/runs/1",
    agentSucceeded: true,
    answer: { outcome: "done", summary: "Wrote the tests." },
    start,
    commits,
    lintSettingsAreMerged: false,
    zones: zones(),
    labels,
    ...changes,
  });
}

const accepts = (actions: Action[]) => !actions.some((action) => action.kind === "addLabel");

/** The refusal of the whole push, the same as for a closed path: the ticket is blocked and says why. */
const refused = (reason: string, shown = ""): Action[] => [
  { kind: "release" },
  { kind: "addLabel", label: "agent:blocked" },
  { kind: "comment", body: expect.toSatisfy((body: string) =>
    ["The factory refused the agent's commits", reason, shown].every((text) => body.includes(text))) },
];

const testsFirst = "has no proven tests yet";
const outside = "outside every open area";
const projectFile = "until all four C# areas are open";

test("a test ticket may change tests and its own area's seam files", () => {
  expect(accepts(implement([tests, plugin, pluginFactory], ["ready-for-agent", "area:github-plugin"]))).toBe(true);
});

test.for([session, chat, "src/ChatApp.WebApi/Controllers/ChatController.cs", "src/ChatApp.sln"])(
  "a test ticket for another area may not change %s",
  (path) =>
    expect(implement([path], ["area:github-plugin"])).toEqual(refused(testsFirst, `> "${path}" in commit 1111111`)),
);

test("product code is refused when the ticket has no area label, also for an area's seam files", () => {
  for (const path of [plugin, chat, "src/ChatApp.WebApi/Controllers/ChatController.cs"])
    expect(implement([path], ["ready-for-agent"])).toEqual(refused(outside, path));
});

test("an open area lets every ticket change its files, and no other area's", () => {
  const withSession = { zones: zones("writer-session") };
  expect(accepts(implement([session], [], withSession))).toBe(true);
  expect(accepts(implement([session], ["area:writer-session"], withSession))).toBe(true);
  expect(implement([plugin], ["area:writer-session"], withSession)).toEqual(refused(outside, plugin));
});

test("a test ticket may change nothing more when other areas are open", () => {
  const changes = { zones: zones(...csharpAreas) };
  for (const path of [session, project, chat])
    expect(implement([path], ["area:chat-ui"], changes)).toEqual(refused(testsFirst, path));
});

test("the chat page opens with its area only, because its tests need no seam", () => {
  expect(implement([chat], ["area:chat-ui"])).toEqual(refused(testsFirst, chat));
  expect(accepts(implement([chat], [], { zones: zones("chat-ui") }))).toBe(true);
});

test("product code outside the five areas is refused when all of them are open", () => {
  const changes = { zones: zones(...csharpAreas, "chat-ui") };
  for (const path of [
    "src/ChatApp.ServiceDefaults/Extensions.cs",
    "src/ChatApp.WebApi/Agents/Prompts/writer.prompty",
    "src/ChatApp.Client/src/App.tsx",
    "src/ChatApp.Client/vite.config.ts",
    "src/NewProject/Program.cs",
    "src",
  ])
    expect(implement([path], [], changes)).toEqual(refused(outside, path));
});

test("project files are refused until all four C# areas are open, and accepted from then on", () => {
  const projects = [project, "src/ChatApp.AppHost/ChatApp.AppHost.csproj", "src/Directory.Packages.props", "src/A.targets"];
  for (const path of projects) {
    for (const closed of csharpAreas) {
      const changes = { zones: zones(...csharpAreas.filter((name) => name !== closed), "chat-ui") };
      for (const labels of [[], [`area:${closed}`]])
        expect(implement([path], labels, changes)).toEqual(refused(projectFile, path));
    }
    expect(accepts(implement([path], [], { zones: zones(...csharpAreas) }))).toBe(true);
  }
});

test.for([
  tests,
  "src/ChatApp.Tests/ChatApp.Tests.csproj",
  "src/ChatApp.Client/src/Chat.test.tsx",
  "src/ChatApp.Client/tests/chat.ts",
  "src/ChatApp.Client/.eslintrc.cjs",
  "src/ChatApp.Client/eslint.config.js",
  "src/ChatApp.Client/package.json",
  "src/ChatApp.Client/package-lock.json",
  "src/ChatApp.Client/vitest.config.ts",
  "README.md",
  "docs/src/a.md",
])("every ticket may change %s, which is no product code", (path) => {
  for (const labels of [[], ["area:github-plugin"]]) expect(accepts(implement([path], labels))).toBe(true);
});

test.for([
  "SRC/ChatApp.WebApi/Program.cs",
  "Src/ChatApp.Tests/Test.cs",
  "src/chatapp.infrastructure/Plugins/GitHubPlugin/GitHubPlugin.cs",
  "src/ChatApp.Tests",
  "src/ChatApp.Tests.Product/A.cs",
  "src/ChatApp.WebApi/A.test.ts",
  "src/ChatApp.Client/src/Chat.test.tsx/a.tsx",
  "src/ChatApp.Client/src/package.json",
  `${plugin}/a.cs`,
])("%s does not pass for a test or for a seam file", (path) => {
  expect(implement([path], ["area:github-plugin"])).toEqual(refused(testsFirst, path));
});

test("a moved file counts at its old path and at its new one", () => {
  // Git reports a move as the old path gone and the new path there.
  const move = (from: string, to: string) => {
    const changes = [
      { path: from, mode: "000000" },
      { path: to, mode: "100644" },
    ];
    return implement([], ["area:github-plugin"], { commits: [{ id: id(1), parents: [start], changes }] });
  };
  expect(move(session, tests)).toEqual(refused(testsFirst, session));
  expect(move(tests, session)).toEqual(refused(testsFirst, session));
  expect(accepts(move(plugin, tests))).toBe(true);
});

test("one refused path refuses the whole push", () => {
  expect(implement([tests, session, "README.md"], ["area:github-plugin"])).toEqual(
    refused(testsFirst, `> "${session}" in commit 2222222`),
  );
});

test("a closed path stays closed for implement when every area is open", () => {
  const changes = { zones: zones(...csharpAreas, "chat-ui") };
  for (const path of ["factory/zones.json", "src/ChatApp.AppHost/Program.cs"])
    expect(implement([path], [], changes)).toEqual(refused("no run may change", path));
});

test("a ticket with two area labels may change neither seam while one of the two is closed", () => {
  const labels = ["area:github-plugin", "area:writer-session"];
  for (const changes of [{}, { zones: zones("writer-session") }]) {
    for (const path of [plugin, session])
      expect(implement([path], labels, changes)).toEqual(refused("more than one area label", path));
    expect(accepts(implement([tests], labels, changes))).toBe(true);
  }
  expect(accepts(implement([plugin, session], labels, { zones: zones("github-plugin", "writer-session") }))).toBe(true);
});

test.for(["area:unknown", "area:constructor", "area:"])("a ticket labelled %s may change tests only", (label) => {
  const changes = { zones: zones("writer-session") };
  expect(implement([session], [label], changes)).toEqual(refused(testsFirst, session));
  expect(accepts(implement([tests], [label], changes))).toBe(true);
});

const area = { state: "open", seamFiles: [session], otherFiles: [] };
test.for<[string, unknown]>([
  ["is missing", undefined],
  ["holds no areas", {}],
  ["holds a list", { areas: [session] }],
  ["holds a state that is not on the list", { areas: { "writer-session": { ...area, state: "Open" } } }],
  ["holds no list of files", { areas: { "writer-session": { ...area, seamFiles: session } } }],
])("implement may change nothing when the zones file %s", ([, zones]) => {
  expect(implement(["README.md"], [], { zones })).toEqual(refused("`factory/zones.json`, could not be read"));
});

test("implement may change nothing when the ticket's labels are missing", () => {
  expect(implement(["README.md"], [], { labels: undefined })).toEqual(refused("The ticket's labels"));
});

// What holds whichever areas the owner has opened.
test("the real zones file names the five areas, with files that exist, and seam files that the area's ticket may change", () => {
  const root = join(import.meta.dirname, "..");
  const real = JSON.parse(readFileSync(join(root, "factory", "zones.json"), "utf8"));
  expect(Object.keys(real.areas)).toEqual([...csharpAreas, "chat-ui"]);
  for (const [name, { seamFiles, otherFiles }] of Object.entries<Record<string, string[]>>(real.areas)) {
    for (const path of [...seamFiles!, ...otherFiles!]) expect(existsSync(join(root, path)), path).toBe(true);
    expect(accepts(implement(seamFiles!, [`area:${name}`], { zones: real }))).toBe(true);
  }
});
