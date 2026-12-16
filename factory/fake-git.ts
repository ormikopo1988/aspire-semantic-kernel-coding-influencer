// The git side of the fake GitHub: a real repository, served over HTTP by git's own server program, and a PR in it
// whose review left fixes.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll } from "vitest";
import { bundleCommits, prepareWorkspace } from "./git.ts";

/** Runs git as anyone could, with no settings of this machine. */
export function git(where: string, ...args: string[]): string {
  const person = ["-c", "user.name=Someone", "-c", "user.email=someone@example.test"];
  const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...person, ...args], { cwd: where, env, encoding: "utf8", stdio: "pipe" }).trim();
}

/** Answers git as GitHub does: anyone may read, and a push needs the App's token. */
export async function serveGit(request: IncomingMessage, response: ServerResponse, root: string): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const { authorization, "content-type": type, "content-encoding": encoding, "git-protocol": protocol } = request.headers;
  const [path, query = ""] = request.url!.split("?");
  const isPush = request.url!.includes("git-receive-pack");
  const known = `Basic ${Buffer.from("x-access-token:app-token").toString("base64")}`;
  if (isPush && authorization !== known) {
    response.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitHub"' }).end();
    return;
  }
  const env = {
    ...{ PATH: process.env.PATH, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: "1", PATH_INFO: path, QUERY_STRING: query },
    ...{ REQUEST_METHOD: request.method, CONTENT_TYPE: type, CONTENT_LENGTH: `${body.length}` },
    ...{ HTTP_CONTENT_ENCODING: encoding, GIT_PROTOCOL: protocol && `${protocol}` },
    ...(isPush && { REMOTE_USER: "x-access-token" }),
  };
  const server = spawn("git", ["http-backend"], { env });
  server.stdin.on("error", () => {});
  server.stdin.end(body);
  const output: Buffer[] = [];
  for await (const chunk of server.stdout) output.push(chunk);
  const answer = Buffer.concat(output);
  const end = answer.indexOf("\r\n\r\n");
  const headers = answer.subarray(0, end).toString().split("\r\n").map((line) => line.split(/: (.*)/, 2) as [string, string]);
  const { Status = "200", ...others } = Object.fromEntries(headers);
  response.writeHead(Number.parseInt(Status), others).end(answer.subarray(end + 4));
}

export const branch = "agent/issue-5-41";
export const standards = "# Standards\n\nNo text is written twice.\n";
const lines = (...changed: string[]) => ["one", "two", ...changed, "five", "six", "seven", ""].join("\n");

/** Writes files into a work tree and commits them. */
export function commit(where: string, files: Record<string, string>, ...more: string[]): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(where, name)), { recursive: true });
    writeFileSync(join(where, name), text);
  }
  git(where, "add", "--all");
  git(where, "commit", "--quiet", "--message", "A change", ...more);
  return git(where, "rev-parse", "HEAD");
}

const place = (folder: string) => ({
  remote: join(folder, "owner", "repository.git"),
  /** The work tree of whoever else pushes to the PR's branch. */
  author: join(folder, "author"),
  checkout: join(folder, "checkout"),
  agentCheckout: join(folder, "agent-checkout"),
  workspace: join(folder, "workspace"),
});

/** A repository on GitHub with a PR that changes the lines 3 and 4 of src/a.ts, and the checkouts of the two jobs. */
function makePr(folder: string) {
  const { remote, author, checkout, agentCheckout, workspace } = place(folder);
  git(folder, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  git(folder, "init", "--quiet", "--initial-branch=main", author);
  const base = commit(author, { "docs/standards.md": standards, "src/a.ts": lines("three", "four") });
  git(author, "switch", "--quiet", "--create", branch);
  const head = commit(author, { "src/a.ts": lines("THREE", "FOUR") });
  git(author, "push", "--quiet", remote, "main", branch);
  for (const path of [checkout, agentCheckout]) git(folder, "clone", "--quiet", "--no-local", remote, path);
  prepareWorkspace(agentCheckout, workspace, { base, head });
  return { base, head };
}

/** Made once and then copied, because git starts slowly on Windows. */
let template: { folder: string; base: string; head: string } | undefined;

afterAll(() => {
  if (template) rmSync(template.folder, { recursive: true, maxRetries: 5 });
});

/** Puts the PR into the folder of a test, and hands over the commits that the given agent makes. */
export function makeReviewedPr(folder: string, agent: (workspace: string) => void) {
  if (!template) {
    const made = mkdtempSync(join(tmpdir(), "factory-pr-template-"));
    template = { folder: made, ...makePr(made) };
  }
  cpSync(template.folder, folder, { recursive: true });
  const { agentCheckout, workspace, ...places } = place(folder);
  const { base, head } = template;
  agent(workspace);
  mkdirSync(join(folder, "results"));
  bundleCommits(workspace, agentCheckout, join(folder, "results", "commits.bundle"), [], head);
  return { ...places, base, head };
}

/** Changes one text of a file and commits that, with an author and a message of its own. */
export function replace(workspace: string, from: string, to: string, message = "A fix"): void {
  const text = readFileSync(join(workspace, "src", "a.ts"), "utf8").replace(from, to);
  commit(workspace, { "src/a.ts": text }, "--author", "octocat <octocat@github.com>", "--message", message);
}
