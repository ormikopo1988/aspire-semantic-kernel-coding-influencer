// Asks git about the repository that the checks run in.
import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";

/** Runs git and gives what it prints. Without optional locks, so that it stays out of the way of a commit. */
export const git = (root: string, ...args: string[]): string =>
  execFileSync("git", ["--no-optional-locks", ...args], { cwd: root, encoding: "utf8", stdio: "pipe", maxBuffer: 2 ** 26 });

/** Splits the output of git's option -z. */
export const split = (output: string) => output.split("\0").filter(Boolean);

/** Every file that git holds or would take, whether or not it is committed yet. */
export function files(root: string): string[] {
  const listed = split(git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"));
  // Git also lists a deleted file, a file in conflict three times, and the folder of a repository inside this one.
  return [...new Set(listed)].filter((path) => lstatSync(join(root, path), { throwIfNoEntry: false })?.isFile());
}
