// Switches the commit hook on. npm runs this at the end of "npm ci --prefix factory".
// The path is relative, so that each worktree of the clone runs the hook of its own checkout.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const hooks = "factory/hooks";
const git = (...args: string[]) => spawnSync("git", args, { cwd: join(import.meta.dirname, ".."), encoding: "utf8" });

const repository = git("rev-parse", "--git-dir");
const current = git("config", "--local", "--get", "core.hooksPath").stdout?.trim();
if (repository.status !== 0) {
  // Nobody can commit here, so this is no failure.
  console.log(`The commit hook is not switched on: ${(repository.stderr ?? repository.error?.message).trim()}`);
} else if (current && current !== hooks) {
  console.error(`FAILED: git already takes this clone's hooks from "${current}", and the commit hook is in ${hooks}.`);
  console.error(`Fix: if you can do without those, run: git config core.hooksPath ${hooks}`);
  process.exitCode = 1;
} else if (!current) {
  // Only when needed: the sandbox of the factory's agent refuses every write to git's configuration.
  const { status, stderr } = git("config", "--local", "core.hooksPath", hooks);
  if (status !== 0) {
    console.error(`FAILED: the commit hook is not switched on: ${stderr.trim()}`);
    console.error(`Fix: run this where git may write its configuration: git config core.hooksPath ${hooks}`);
    process.exitCode = 1;
  }
}
