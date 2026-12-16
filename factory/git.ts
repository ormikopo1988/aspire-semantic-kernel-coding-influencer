// Moves an agent's commits from its work tree into a bundle, and reads them out of it on another runner. Nothing here
// trusts the agent: its repository and its bundle are only ever fetched from, and its files are never checked out.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clean } from "./clean.ts";
import type { Commit } from "./commits.ts";

/** The one ref a bundle carries. */
const handover = "refs/factory/handover";
/**
 * Claude Code's sandbox puts an empty device at each of these in the work tree, to stop a command from writing there.
 * Git cannot add a device, so without this list "git add --all" fails. Seen with version 2.1.347.
 */
const placeholders = [
  ...[".bash_profile", ".bashrc", ".claude", ".gitconfig", ".gitmodules", ".idea", ".mcp.json", ".profile"],
  ...[".ripgreprc", ".vscode", ".zprofile", ".zshrc"],
];
const fetchOptions = ["--quiet", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head"];

/** Runs git with nothing of this step's environment, which holds a key or a token. */
export function git(folder: string, args: string[], input?: string): string {
  const settings = { "core.hooksPath": "/dev/null", "gc.auto": "0", "transfer.fsckObjects": "true" };
  const options = Object.entries(settings).flatMap(([name, value]) => ["-c", `${name}=${value}`]);
  try {
    return execFileSync("git", [...options, ...args], {
      cwd: folder,
      input: input ?? "",
      encoding: "utf8",
      stdio: "pipe",
      timeout: 60_000,
      maxBuffer: 2 ** 26,
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_NO_LAZY_FETCH: "1",
        GIT_NO_REPLACE_OBJECTS: "1",
      },
    });
  } catch (error) {
    // As JSON on one line, so that no text of the agent starts a line, where the runner would read it as a command.
    const { stderr, message } = error as { stderr?: string; message: string };
    throw new Error(`git ${args[0]} failed: ${JSON.stringify(stderr || message)}`);
  }
}

/** The two ends of a PR, as commits that the checkout holds. */
export type Range = { base: string; head: string };

/**
 * Gives the agent a repository of its own at the checkout's commit, with a name to commit under and no remote.
 * For a PR it stands at the PR's newest commit, and a branch named base marks what the PR goes into.
 */
export function prepareWorkspace(checkout: string, workspace: string, pullRequest?: Range): void {
  git(checkout, ["clone", "--quiet", "--no-local", "--no-tags", checkout, workspace]);
  if (pullRequest) {
    // A fetch asks for refs, so both commits get one first. That fails when the PR's commit is no longer there.
    const refs = Object.entries(pullRequest).map(([name, commit]) => {
      git(checkout, ["update-ref", `refs/factory/${name}`, commit]);
      return `+refs/factory/${name}:refs/heads/${name}`;
    });
    git(workspace, ["fetch", ...fetchOptions, checkout, ...refs]);
    git(workspace, ["checkout", "--quiet", "--detach", "refs/heads/head"]);
    git(workspace, ["branch", "--quiet", "-D", "head"]);
  }
  git(workspace, ["remote", "remove", "origin"]);
  git(workspace, ["config", "user.name", "Software factory agent"]);
  git(workspace, ["config", "user.email", "agent@factory.invalid"]);
  writeFileSync(join(workspace, ".git", "info", "exclude"), placeholders.map((name) => `/${name}\n`).join(""));
}

/**
 * Bundles what the agent committed on top of the commit it started from, and says how many commits that is. No file when
 * there is none. Throws when they hold a secret: the bundle becomes public, and nothing can be cleaned out of it.
 */
export function bundleCommits(
  workspace: string,
  checkout: string,
  bundle: string,
  secrets: string[],
  start = "HEAD",
): number {
  // Commands in an agent's repository could run what it planted there. A fetch from it is the way git calls safe:
  // https://git-scm.com/docs/git#_security
  git(checkout, ["fetch", ...fetchOptions, workspace, `+HEAD:${handover}`]);
  const range = [`${start}..${handover}`];
  const count = Number(git(checkout, ["rev-list", "--count", ...range]));
  if (count === 0) return 0;

  const shown = ["--format=raw", "--patch", "--unified=0", "--text", "--no-textconv", "--no-ext-diff", "--no-renames"];
  const changes = git(checkout, ["log", ...shown, "--diff-merges=separate", ...range]);
  // What a commit takes out was public before, or came in with a commit that is checked here too.
  const added = changes.split("\n").filter((line) => !line.startsWith("-")).join("\n");
  if (clean(added, secrets) !== added)
    throw new Error("The agent's commits hold a secret, so they are not handed over. Its form is in factory/clean.ts.");
  git(checkout, ["bundle", "create", "--quiet", bundle, handover, `^${start}`]);
  return count;
}

/** Reads the commits in a bundle that come after the starting commit, oldest first. None when there is no bundle. */
export function readCommits(checkout: string, bundle: string, start: string): Commit[] | "unreadable" {
  if (!existsSync(bundle)) return [];
  try {
    // A fetch also takes other files than a bundle, such as one that names a repository elsewhere.
    git(checkout, ["bundle", "verify", "--quiet", bundle]);
    // Git checks the form of every object here, and that no object is missing.
    git(checkout, ["fetch", ...fetchOptions, bundle, `+${handover}:${handover}`]);
    const lines = git(checkout, ["rev-list", "--reverse", "--topo-order", "--parents", `${start}..${handover}`]);
    const commits = lines.split("\n").filter(Boolean).map((line) => line.split(" "));
    return commits.map(([id, ...parents]) => ({ id: id!, parents, changes: readChanges(checkout, id!) }));
  } catch (error) {
    console.error("FAILED: reading the agent's bundle:", (error as Error).message);
    return "unreadable";
  }
}

function readChanges(checkout: string, commit: string): Commit["changes"] {
  const options = ["--no-commit-id", "--raw", "--no-renames", "-r", "-z"];
  // Two fields per path: ":<old mode> <new mode> <old id> <new id> <status>", and the path as it is.
  const fields = git(checkout, ["diff-tree", ...options, commit]).split("\0");
  const changes: Commit["changes"] = [];
  for (let index = 0; index + 1 < fields.length; index += 2)
    changes.push({ path: fields[index + 1]!, mode: fields[index]!.split(" ")[1]! });
  return changes;
}
