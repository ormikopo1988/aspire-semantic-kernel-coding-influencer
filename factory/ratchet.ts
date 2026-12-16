// A ratchet: a list of known faults that can only get shorter. Spec: docs/factory/spec.md, section 4.
// A list is ratchets/<name>.txt, with one fault per line. A fault that is there three times has three lines, and a line
// that starts with "#" is a comment. To add a list, give a check in check.ts a "find" that ends in ratchet(), and commit
// the filled list in the same change.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./repository.ts";
import type { Finding } from "./umbrella.ts";

/** Compares the faults found now with the list, and the list with the one that main had where this branch left it. */
export function ratchet(root: string, name: string, found: string[], repair: string): Finding[] {
  const path = `ratchets/${name}.txt`;
  const base = mergeBase(root);
  if (typeof base !== "string") return [base];
  const isOnMain = git(root, "ls-tree", "--name-only", base, "--", path) !== "";

  if (!existsSync(join(root, path))) {
    const output = `The list ${path} is missing. An empty list stays too, so that nobody can start a longer one.`;
    const fix = isOnMain
      ? `git restore --source ${base.slice(0, 12)} ${path}`
      : `add it, with these lines:\n${found.join("\n")}`;
    return [{ output, fix }];
  }
  const listed = read(readFileSync(join(root, path), "utf8"));
  // The change that first adds a list may fill it.
  const added = isOnMain ? without(listed, read(git(root, "show", `${base}:${path}`))) : [];
  const findings: Finding[] = [];
  const report = (entries: string[], what: string, fix: string) => {
    if (entries.length > 0) findings.push({ output: `${what}\n${entries.join("\n")}`, fix });
  };
  report(without(found, listed), `New, and not among the known faults in ${path}:`, repair);
  report(added, `Added to ${path}, a list that may only get shorter:`, `delete these lines from ${path}. Instead, ${repair}`);
  report(
    without(without(listed, found), added),
    `Fixed, but still in ${path}:`,
    `delete these lines from ${path}, so that the faults cannot come back unseen.`,
  );
  return findings;
}

const read = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

/** The entries that the others do not match, one for one. */
function without(entries: string[], others: string[]): string[] {
  const left = [...others];
  return entries.filter((entry) => {
    const index = left.indexOf(entry);
    if (index >= 0) left.splice(index, 1);
    return index < 0;
  });
}

/** The commit where this branch left main, or why nobody can tell. */
function mergeBase(root: string): string | Finding {
  // origin/main comes first: a pull request's checkout has no other, and a commit made on the local main moves that one.
  // The local main is for a repository without a remote, such as the one of the factory's agent.
  const names = ["refs/remotes/origin/main", "refs/heads/main"];
  const known = git(root, "for-each-ref", "--format=%(refname)", ...names).split("\n");
  const main = names.find((name) => known.includes(name));
  if (!main)
    return {
      output: "This clone does not know the branch main, so nobody can tell whether a list of known faults got longer.",
      fix: "git fetch origin main:refs/remotes/origin/main",
    };
  try {
    return git(root, "merge-base", "HEAD", main).trim();
  } catch {
    return {
      output: `This clone lacks the history back to ${main}, so nobody can tell whether a list of known faults got longer.`,
      fix: "git fetch --unshallow origin",
    };
  }
}
