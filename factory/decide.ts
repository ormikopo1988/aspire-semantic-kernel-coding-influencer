// The seam: every decision of the factory is made here. A snapshot of GitHub goes in, a list of actions comes out.
// This file reads nothing and changes nothing; run.ts does both. Spec: docs/factory/spec.md, section 5, "Seam".
import { type Handover, refuseCommits, type Task } from "./commits.ts";
import { quote } from "./quote.ts";

const trigger = "agent:tracer";
const blocked = "agent:blocked";
const needsHuman = "needs-a-human";
/** Opens every comment about a run. GitHub does not show it, and it keeps the comment out of an agent's input. */
const statusMarker = "<!-- factory:status -->";
export const claimLabel = "agent:in-progress";

/** The numeric id of a GitHub account. Null when GitHub names none, as for a deleted account, and then never trusted. */
export type Id = number | null;

/** A text and everyone who had a hand in it. */
type Written = {
  author: Id;
  editors: Id[];
  /** False when GitHub did not give everything: then someone may be missing from this snapshot. */
  historyIsWhole: boolean;
  body: string;
};

/** A ticket or a PR. Its editors are those of its title and of its body. */
export type Item = Written & {
  title: string;
  labels: string[];
  /** Every time a label was added, oldest first. */
  labelled: { label: string; by: Id }[];
  /** A PR whose branch is in a fork, or in a repository that is gone. */
  fromAnotherRepository: boolean;
  comments: Written[];
};

/** The owner's ids, and the App's bot apart from them: it may write text, but has fewer rights to start a run. */
export type Trust = { owners: number[]; app: number };

export type Snapshot =
  // No sender when another run or a schedule started this one: then the item's timeline alone says who did.
  | { stage: "claim"; item: Item; sender?: number; trust: Trust }
  // Its labels may be missing: the release must not depend on one more read that can fail.
  | (Handover & {
      stage: "publish";
      task: Task;
      runUrl: string;
      /** False when the agent's job failed, was cancelled or never started. Then nothing it left behind counts. */
      agentSucceeded: boolean;
      /** As the agent's job handed it over, so its form is not known yet. */
      answer: unknown;
    });

/** Everything the factory can do. There is no approve and no merge. Later tasks add their kinds from the spec's list. */
export type Action =
  /** The input is all the text an agent may read: file names, and what each holds. */
  | { kind: "claim"; input: Record<string, string> }
  | { kind: "release" }
  | { kind: "addLabel"; label: string }
  | { kind: "removeLabel"; label: string }
  | { kind: "comment"; body: string };

export function decide(snapshot: Snapshot): Action[] {
  return snapshot.stage === "claim" ? claim(snapshot) : publish(snapshot);
}

function claim({ item, sender, trust }: Extract<Snapshot, { stage: "claim" }>): Action[] {
  if (!item.labels.includes(trigger) || item.labels.includes(claimLabel)) return [];

  // Nobody else's comment reaches the agent, so nothing about it can refuse the item either.
  const comments = item.comments.filter(
    ({ author, body }) => isTrusted(author, trust) && !isStatus(author, body, trust),
  );
  const reason = refuseStart(item, sender, trust) ?? refuseText([item, ...comments], trust);
  if (reason)
    return [
      { kind: "removeLabel", label: trigger },
      { kind: "addLabel", label: needsHuman },
      statusComment(`The factory refused this and took the label \`${trigger}\` off. ${reason}`),
    ];

  const input = { "ticket.md": `# ${item.title}\n\n${item.body}\n` };
  const commentFiles = comments.map(({ author, body }, index) => [
    `comment-${index + 1}-${author === trust.app ? "factory" : "owner"}.md`,
    `${body}\n`,
  ]);
  const staleLabels = [blocked, needsHuman].filter((label) => item.labels.includes(label));
  return [
    { kind: "claim", input: { ...input, ...Object.fromEntries(commentFiles) } },
    ...[trigger, ...staleLabels].map((label): Action => ({ kind: "removeLabel", label })),
  ];
}

/** The App is no starter here: none of its hand-offs (spec, section 6, item 1) goes to the tracer. */
function refuseStart(item: Item, sender: number | undefined, trust: Trust): string | undefined {
  const latest = item.labelled.findLast((event) => event.label === trigger)?.by ?? null;
  const starters = sender === undefined ? [latest] : [latest, sender];
  if (!starters.every((id) => id !== null && trust.owners.includes(id))) return "Only the owner's label starts a run.";
  if (item.fromAnotherRepository) return "This is a PR from a fork: its branch is not in this repository.";
}

function refuseText(texts: Written[], trust: Trust): string | undefined {
  if (!texts.every((text) => text.historyIsWhole))
    return "Its history could not be read whole, so nobody can tell who wrote its text. Open a new ticket for this work.";
  if (!texts.every((text) => [text.author, ...text.editors].every((id) => isTrusted(id, trust))))
    return "An outsider wrote or edited its text. To have this done, write your own ticket for it.";
}

const isTrusted = (id: Id, trust: Trust) => id !== null && (id === trust.app || trust.owners.includes(id));

// Only the App's own comments count: the owner may quote the marker.
const isStatus = (author: Id, body: string, trust: Trust) => author === trust.app && body.startsWith(statusMarker);

/** Whatever the agent wrote goes into the second text, and never into the first. */
function statusComment(text: string, fromAgent?: string): Action {
  const quotation = fromAgent === undefined ? "" : `\n\nFrom the agent:\n\n${quote(fromAgent)}`;
  return { kind: "comment", body: `${statusMarker}\n${text}${quotation}` };
}

function publish({ runUrl, agentSucceeded, answer, task, ...handover }: Extract<Snapshot, { stage: "publish" }>): Action[] {
  const link = `[Open the run](${runUrl})`;
  const block = (reason: string, fromAgent?: string): Action[] => [
    { kind: "release" },
    { kind: "addLabel", label: blocked },
    statusComment(
      `${reason} The claim on this ticket is released. To try again, put the label \`${trigger}\` back. ${link}`,
      fromAgent,
    ),
  ];
  if (!agentSucceeded) return block("The tracer's run did not succeed.");
  if (!isAnswer(answer)) return block("The agent's answer does not have the required form.");
  if (answer.outcome === "blocked") return block("The agent could not do it.", answer.summary);
  const refusal = refuseCommits(handover, task);
  if (refusal) return block(`The factory refused the agent's commits. ${refusal.reason}`, refusal.shown);

  const passed = `Commits that passed the checks: ${handover.commits.length}. The tracer pushes none.`;
  return [
    { kind: "release" },
    statusComment(`The tracer claimed this ticket and released it again. ${passed} ${link}`, answer.summary),
  ];
}

function isAnswer(answer: unknown): answer is { outcome: "done" | "blocked"; summary: string } {
  const { outcome, summary } = Object(answer);
  return (outcome === "done" || outcome === "blocked") && typeof summary === "string";
}
