// Judges the commits an agent handed over, before anything may push them. It reads nothing: git.ts reads the bundle.
// Spec: docs/factory/spec.md, section 6, item 8.
import { zoneJudge } from "./zones.ts";

/**
 * Lines that a commit puts in the place of others, counted from 1. Where a side has no lines, its place is right after
 * the line it names: the way git writes it.
 */
export type Hunk = { from: number; lines: number; newFrom: number; newLines: number };

/** The hunks are read only for a review, whose fixes are held to the PR's own lines. */
export type Change = { path: string; mode: string; hunks?: Hunk[] };

export type Commit = {
  id: string;
  parents: string[];
  /** Every path that this commit alone changes, and what is there after it. A moved file is two: gone here, new there. */
  changes: Change[];
};

/** Why commits may not be pushed, and what shows it, in the agent's own words. */
export type Refusal = { reason: string; shown?: string };

/** The tasks whose agents hand over commits. */
export type Task = "tracer" | "review" | "implement" | "retro";

/** An agent's commits, oldest first, or the fact that its bundle could not be read. */
export type Handover = {
  /** The commit the agent started from, as the orchestrator knows it. */
  start: string;
  commits: Commit[] | "unreadable";
  /** Whether main has the frontend's lint settings: from then on they are closed. */
  lintSettingsAreMerged: boolean;
  /** For implement: what zones.json holds on main, whose form is not known yet. Without it implement is refused. */
  zones?: unknown;
  /** For implement: the labels of its ticket. Missing when they could not be read, and then implement is refused. */
  labels?: string[];
};

export const lintSettings = "src/ChatApp.Client/eslint.config.js";
/** The instructions that agents work by. */
const steeringFiles = ["CLAUDE.md", "docs/standards.md"];
const closedPaths = [
  ...[".github", "factory", ".claude", "docs/factory", "infra", "azure.yaml", "src/ChatApp.AppHost"],
  ...[".gitleaksignore", ".gitleaks.toml"], // Either can silence the secret scan.
];
/** Closed in every folder below the root, for retro too: an agent that works there would follow them. */
const closedNames = ["claude.md", ".claude"];
/**
 * .NET's build settings and NuGet's, closed in every folder. They reach every project below them, and could switch off
 * warnings as errors or the audit of packages.
 */
const buildSettings = /^(directory\.(build|solution)\..+|nuget\.config)$/i;
/** Open although its folder is closed, because upgrades need it. In this spelling only. */
const openFile = "src/ChatApp.AppHost/ChatApp.AppHost.csproj";

/** What may be at a path after a commit: nothing, an ordinary file, or a program. */
const allowedModes = ["000000", "100644", "100755"];

// Windows drops a dot or a space at the end and knows short names such as FACTOR~1, and Unicode spells one letter in
// many ways. A name outside this list could be a closed path under another spelling.
const plainName = /^[\w .,@()[\]{}#$!%&'+=-]*[\w,@()[\]{}#$!%&'+=-]$/;
const isPlain = (path: string) =>
  path.split("/").every((name) => plainName.test(name) && name.toLowerCase() !== ".git");

/** Why none of these commits may be pushed. Nothing when they may be. */
export function refuseCommits(
  { start, commits, lintSettingsAreMerged, zones, labels }: Handover,
  task: Task,
): Refusal | undefined {
  if (commits === "unreadable") return { reason: "They could not be read on top of the starting commit." };

  // One line also means no merge, which could hide a change from a look at its first parent.
  if (!commits.every(({ parents }, index) => parents.length === 1 && parents[0] === (commits[index - 1]?.id ?? start)))
    return { reason: "They do not build on the starting commit in one line." };

  const closed = [
    ...closedPaths,
    ...(task === "retro" ? [] : steeringFiles),
    ...(lintSettingsAreMerged ? [lintSettings] : []),
  ].map((path) => `${path.toLowerCase()}/`);
  // Without regard to capitals, as Windows and macOS compare paths. The slash lets a folder's own name match too.
  const isClosed = (path: string) =>
    path !== openFile &&
    (closed.some((entry) => `${path.toLowerCase()}/`.startsWith(entry)) ||
      path.toLowerCase().split("/").slice(1).some((name) => closedNames.includes(name)) ||
      path.split("/").some((name) => buildSettings.test(name)));

  const refuseInZones = task === "implement" ? zoneJudge(zones, labels) : undefined;

  for (const { id, changes } of commits)
    for (const { path, mode } of changes) {
      const shown = `${JSON.stringify(path)} in commit ${id.slice(0, 7)}`;
      if (!isPlain(path)) return { reason: "A path has a name that not every system reads the same way.", shown };
      if (isClosed(path)) return { reason: "They touch a path that no run may change.", shown };
      if (!allowedModes.includes(mode)) return { reason: "They add a link or a submodule.", shown };
      const reason = refuseInZones?.(path);
      if (reason) return { reason, shown };
    }
}
