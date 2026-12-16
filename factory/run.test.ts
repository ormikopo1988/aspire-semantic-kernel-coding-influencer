// Runs run.ts as the workflow does, as its own process, against a fake GitHub that keeps one ticket in memory.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

let ticket: { labels: string[]; comments: string[] };
/** Requests the fake GitHub answers with a 500, such as "POST /comments". */
let broken: string[];
let github: Server;
let folder: string;

beforeEach(async () => {
  ticket = { labels: [], comments: [] };
  broken = [];
  folder = mkdtempSync(join(tmpdir(), "factory-run-"));
  github = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const [status, body] = answer(`${request.method} ${request.url}`, request.headers.authorization, text);
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  await new Promise((resolve) => github.close(resolve));
  rmSync(folder, { recursive: true });
});

function answer(request: string, authorization: string | undefined, text: string): [number, unknown] {
  if (authorization !== "Bearer app-token") return [401, { message: "Bad credentials" }];
  const call = request.replace("/repos/owner/repository/issues/7", "");
  if (broken.includes(call)) return [500, { message: "Server Error" }];
  if (call === "GET /labels?per_page=100") return [200, ticket.labels.map((name) => ({ name }))];
  if (call === "POST /labels") {
    ticket.labels.push(...JSON.parse(text).labels);
    return [200, []];
  }
  if (call === "POST /comments") {
    ticket.comments.push(JSON.parse(text).body);
    return [201, {}];
  }
  const label = ticket.labels.find((name) => call === `DELETE /labels/${encodeURIComponent(name)}`);
  if (!label) return [404, { message: "Label does not exist" }];
  ticket.labels = ticket.labels.filter((name) => name !== label);
  return [200, []];
}

function run(stage: string, jobStatus = "success"): Promise<{ exitCode: number; output: string; errors: string }> {
  const outputFile = join(folder, "output");
  writeFileSync(outputFile, "");
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot, // Windows needs it to open a socket.
    APP_TOKEN: "app-token",
    ISSUE_NUMBER: "7",
    JOB_STATUS: jobStatus,
    GITHUB_API_URL: `http://127.0.0.1:${(github.address() as AddressInfo).port}`,
    GITHUB_OUTPUT: outputFile,
    GITHUB_REPOSITORY: "owner/repository",
    GITHUB_RUN_ID: "42",
    GITHUB_SERVER_URL: "https://github.test",
  };
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [join(import.meta.dirname, "run.ts"), stage], { env }, (_, __, errors) =>
      resolve({ exitCode: child.exitCode ?? -1, output: readFileSync(outputFile, "utf8"), errors }),
    );
  });
}

test("the claim swaps the trigger for the claim label and tells the workflow it holds the claim", async () => {
  ticket.labels = ["bug", "agent:tracer"];
  expect(await run("claim")).toMatchObject({ exitCode: 0, output: "claimed=true\n" });
  expect(ticket.labels).toEqual(["bug", "agent:in-progress"]);
});

test("the claim is reported even when GitHub refuses half of it, so that the workflow releases it", async () => {
  ticket.labels = ["agent:tracer"];
  broken = ["DELETE /labels/agent%3Atracer"];
  expect(await run("claim")).toMatchObject({ exitCode: 1, output: "claimed=true\n" });
  expect(ticket.labels).toContain("agent:in-progress");
});

test("a ticket that another run holds is left as it is, and no claim is reported", async () => {
  ticket.labels = ["agent:tracer", "agent:in-progress"];
  expect(await run("claim")).toMatchObject({ exitCode: 0, output: "" });
  expect(ticket).toEqual({ labels: ["agent:tracer", "agent:in-progress"], comments: [] });
});

test("the release after a good run takes the claim off and comments with a link to the run", async () => {
  ticket.labels = ["bug", "agent:in-progress"];
  expect(await run("publish")).toMatchObject({ exitCode: 0 });
  expect(ticket.labels).toEqual(["bug"]);
  expect(ticket.comments).toEqual([expect.stringContaining("https://github.test/owner/repository/actions/runs/42")]);
});

test.for(["failure", "cancelled"])("the release after a run that ended in %s blocks the ticket", async (jobStatus) => {
  ticket.labels = ["agent:in-progress"];
  expect(await run("publish", jobStatus)).toMatchObject({ exitCode: 0 });
  expect(ticket.labels).toEqual(["agent:blocked"]);
  expect(ticket.comments).toEqual([expect.stringContaining("did not succeed")]);
});

test("the release passes when the claim label is already gone", async () => {
  expect(await run("publish")).toMatchObject({ exitCode: 0 });
  expect(ticket.comments).toHaveLength(1);
});

test("one refused action does not stop the others, and the step fails and names it", async () => {
  ticket.labels = ["agent:in-progress"];
  broken = ["DELETE /labels/agent%3Ain-progress"];
  const { exitCode, errors } = await run("publish", "failure");
  expect(exitCode).toBe(1);
  expect(errors).toContain("DELETE /labels/agent%3Ain-progress answered 500");
  expect(ticket.labels).toContain("agent:blocked");
  expect(ticket.comments).toHaveLength(1);
});

test("a whole run that fails, then one that succeeds after the trigger is put back, leaves the ticket as it was", async () => {
  ticket.labels = ["bug", "agent:tracer"];
  await run("claim");
  expect(ticket.labels).toEqual(["bug", "agent:in-progress"]);
  await run("publish", "failure");
  expect(ticket.labels).toEqual(["bug", "agent:blocked"]);

  ticket.labels.push("agent:tracer");
  await run("claim");
  expect(ticket.labels).toEqual(["bug", "agent:in-progress"]);
  await run("publish", "success");
  expect(ticket.labels).toEqual(["bug"]);
  expect(ticket.comments).toHaveLength(2);
});
