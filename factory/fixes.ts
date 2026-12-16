// Judges the small fixes that a review made on the factory's own PR, before they may be pushed. It reads nothing.
// Spec: docs/factory/spec.md, section 5, "Review".
import { type Change, type Commit, type Handover, type Hunk, type Refusal, refuseCommits } from "./commits.ts";

/** What a fix is called, in its commit and in the verdict. */
export const fixTitle = (number: number, count: number) => `Review fix ${number} of ${count}`;

/**
 * Why none of these fixes may be pushed. Nothing when they may be: then each is a commit of its own for one finding, and
 * changes only lines of the PR. The findings name their fixes by number, counted from 1. The changed lines are the PR's,
 * by file.
 */
export function refuseFixes(
  handover: Handover & { commits: Commit[] },
  named: number[],
  changedLines: Map<string, number[]>,
): Refusal | undefined {
  const refusal = refuseCommits(handover, "review");
  if (refusal) return refusal;

  const { commits } = handover;
  if (named.length !== commits.length || !commits.every((_, index) => named.includes(index + 1)))
    return { reason: "Each fix must be one commit for one finding, and these do not match." };

  const open = new Map([...changedLines].map(([path, lines]) => [path, new Set(lines)]));
  for (const { id, changes } of commits) {
    if (changes.length === 0) return { reason: "One of the commits changes nothing." };
    for (const change of changes) {
      const lines = open.get(change.path) ?? new Set();
      if (!isWithin(change, lines))
        return {
          reason: "They go outside the lines that this PR changed.",
          shown: `${JSON.stringify(change.path)} in commit ${id.slice(0, 7)}`,
        };
      open.set(change.path, after(change.hunks, lines));
    }
  }
}

/** Whether a change takes the place of these lines only, or adds lines right beside one of them. */
function isWithin(change: Change, lines: Set<number>): change is Change & { hunks: Hunk[] } {
  const isInside = ({ from, lines: count }: Hunk) => {
    if (count === 0) return lines.has(from) || lines.has(from + 1);
    for (let line = from; line < from + count; line++) if (!lines.has(line)) return false;
    return true;
  };
  // Without a hunk it changes the file and no line of it, as a new file mode does.
  return change.hunks !== undefined && change.hunks.length > 0 && change.hunks.every(isInside);
}

/** Where the same lines are after a change, and the new lines with them. */
function after(hunks: Hunk[], lines: Set<number>): Set<number> {
  const moved = new Set<number>();
  for (const line of lines) {
    if (hunks.some((hunk) => line >= hunk.from && line < hunk.from + hunk.lines)) continue;
    const before = hunks.filter((hunk) => hunk.from < line);
    moved.add(before.reduce((place, hunk) => place + hunk.newLines - hunk.lines, line));
  }
  for (const { newFrom, newLines } of hunks)
    for (let line = newFrom; line < newFrom + newLines; line++) moved.add(line);
  return moved;
}
