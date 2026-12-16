// run.ts as the workflow runs it: what it does with the results of an agent that worked on a ticket.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { done, fake, handOver, run } from "./fake-github.ts";

test("the release after a good run takes the claim off and comments with a link to the run", async () => {
  fake.ticket.labels = ["bug", "agent:in-progress"];
  handOver(done, "docs/a.md");
  expect(await run("publish")).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toEqual(["bug"]);
  expect(fake.ticket.comments).toEqual([expect.stringContaining("https://github.test/owner/repository/actions/runs/42")]);
  expect(fake.ticket.comments[0]).toContain("Commits that passed the checks: 1.");
  expect(fake.ticket.comments[0]).toContain("> Added a file.");
});

test("commits that touch a closed path are refused, and the claim is released", async () => {
  fake.ticket.labels = ["agent:in-progress"];
  handOver(done, ".github/workflows/a.yml");
  expect(await run("publish")).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toEqual(["agent:blocked"]);
  expect(fake.ticket.comments).toEqual([expect.stringContaining('".github/workflows/a.yml"')]);
});

/** Puts a list of areas on main, where the agent's commits cannot reach it. */
function mergeZones(text: string): void {
  mkdirSync(join(fake.folder, "checkout", "factory"), { recursive: true });
  writeFileSync(join(fake.folder, "checkout", "factory", "zones.json"), text);
}

test("implement is judged by the areas on main and by the area label that the ticket has", async () => {
  const path = "src/ChatApp.WebApi/Agents/CreativeWriterSession.cs";
  const area = { state: "tests first", seamFiles: [path], otherFiles: [] };
  handOver(done, path);
  mergeZones(JSON.stringify({ areas: { "writer-session": area } }));
  fake.ticket.labels = ["area:writer-session", "agent:in-progress"];
  expect(await run("publish", "success", { TASK: "implement" })).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toEqual(["area:writer-session"]);

  fake.ticket.labels = ["agent:in-progress"];
  expect(await run("publish", "success", { TASK: "implement" })).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toEqual(["agent:blocked"]);
  expect(fake.ticket.comments[1]).toContain("outside every open area");
  expect(fake.ticket.comments[1]).toContain(`"${path}"`);
});

test("implement is refused, and its claim released, when the areas or the labels cannot be read", async () => {
  handOver(done, "docs/a.md");
  for (const [text, failing, reason] of [
    ["{", [], "`factory/zones.json`, could not be read"],
    ['{ "areas": {} }', ["GET /labels?per_page=100"], "The ticket's labels, which name its area, could not be read"],
  ] as const) {
    mergeZones(text);
    fake.broken = [...failing];
    fake.ticket = { labels: ["agent:in-progress"], comments: [] };
    expect(await run("publish", "success", { TASK: "implement" })).toMatchObject({ exitCode: 0 });
    expect(fake.ticket).toEqual({ labels: ["agent:blocked"], comments: [expect.stringContaining(reason)] });
  }
});

test("a task that is not on the list stops the step, so that a typing error cannot switch a rule off", async () => {
  const { exitCode, errors } = await run("publish", "success", { TASK: "implment" });
  expect(exitCode).toBe(1);
  expect(errors).toContain('TASK is "implment"');
});

test("a bundle for another starting commit is refused, and the claim is released", async () => {
  fake.ticket.labels = ["agent:in-progress"];
  handOver(done, "docs/a.md");
  expect(await run("publish", "success", { START_COMMIT: "a".repeat(40) })).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toEqual(["agent:blocked"]);
  expect(fake.ticket.comments).toEqual([expect.stringContaining("could not be read on top of the starting commit")]);
});

test("the frontend's lint settings are closed once main has them", async () => {
  handOver(done, "src/ChatApp.Client/eslint.config.js");
  await run("publish");
  const merged = join(fake.folder, "checkout", "src", "ChatApp.Client");
  mkdirSync(merged, { recursive: true });
  writeFileSync(join(merged, "eslint.config.js"), "");
  await run("publish");
  expect(fake.ticket.comments).toEqual([
    expect.stringContaining("Commits that passed the checks: 1."),
    expect.stringContaining("They touch a path that no run may change."),
  ]);
});

test.for<[string, string | undefined]>([
  ["is missing", undefined],
  ["is no JSON", "{"],
])("the claim is released when the answer %s", async ([, answer]) => {
  fake.ticket.labels = ["agent:in-progress"];
  handOver(answer);
  expect(await run("publish")).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toEqual(["agent:blocked"]);
  expect(fake.ticket.comments).toEqual([expect.stringContaining("does not have the required form")]);
});

const endings = ["failure", "cancelled", "skipped"];
test.for(endings)("the release after an agent job that ended in %s blocks the ticket", async (agentResult) => {
  fake.ticket.labels = ["agent:in-progress"];
  expect(await run("publish", agentResult)).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.labels).toEqual(["agent:blocked"]);
  expect(fake.ticket.comments).toEqual([expect.stringContaining("did not succeed")]);
});

test("the release passes when the claim label is already gone", async () => {
  handOver(done);
  expect(await run("publish")).toMatchObject({ exitCode: 0 });
  expect(fake.ticket.comments).toHaveLength(1);
});

test("one refused action does not stop the others, and the step fails and names it", async () => {
  fake.ticket.labels = ["agent:in-progress"];
  fake.broken = ["DELETE /labels/agent%3Ain-progress"];
  const { exitCode, errors } = await run("publish", "failure");
  expect(exitCode).toBe(1);
  expect(errors).toContain("DELETE /labels/agent%3Ain-progress answered 500");
  expect(fake.ticket.labels).toContain("agent:blocked");
  expect(fake.ticket.comments).toHaveLength(1);
});
