// The seam: every decision of the factory is made here. A snapshot of GitHub goes in, a list of actions comes out.
// This file reads nothing and changes nothing; run.ts does both. Spec: docs/factory/spec.md, section 5, "Seam".

const trigger = "agent:tracer";
const blocked = "agent:blocked";
export const claimLabel = "agent:in-progress";

export type Snapshot =
  | { stage: "claim"; labels: string[] }
  // No labels here: the release must not depend on one more read that can fail.
  | { stage: "publish"; succeeded: boolean; runUrl: string };

/** Everything the factory can do. There is no approve and no merge. Later tasks add their kinds from the spec's list. */
export type Action =
  | { kind: "claim" }
  | { kind: "release" }
  | { kind: "addLabel"; label: string }
  | { kind: "removeLabel"; label: string }
  | { kind: "comment"; body: string };

export function decide(snapshot: Snapshot): Action[] {
  return snapshot.stage === "claim" ? claim(snapshot.labels) : publish(snapshot.succeeded, snapshot.runUrl);
}

function claim(labels: string[]): Action[] {
  if (!labels.includes(trigger) || labels.includes(claimLabel)) return [];
  const actions: Action[] = [{ kind: "claim" }, { kind: "removeLabel", label: trigger }];
  if (labels.includes(blocked)) actions.push({ kind: "removeLabel", label: blocked });
  return actions;
}

function publish(succeeded: boolean, runUrl: string): Action[] {
  const link = `[Open the run](${runUrl})`;
  if (succeeded)
    return [
      { kind: "release" },
      { kind: "comment", body: `The tracer claimed this ticket and released it again. ${link}` },
    ];
  return [
    { kind: "release" },
    { kind: "addLabel", label: blocked },
    {
      kind: "comment",
      body: `The tracer's run did not succeed, and its claim on this ticket is released. To try again, put the label \`${trigger}\` back. ${link}`,
    },
  ];
}
