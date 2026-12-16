// The seam: every decision of the factory is made here. A snapshot of GitHub goes in, a list of actions comes out.
// This file reads nothing and changes nothing; run.ts does both. Spec: docs/factory/spec.md, section 5, "Seam".
import { type Handover, refuseCommits } from "./commits.ts";
import { fixTitle, refuseFixes } from "./fixes.ts";
import { quote } from "./quote.ts";
import { type Evidence, type Fixes, judge, writeReview } from "./verdict.ts";

/** The tasks that exist, and what differs between their claims. */
export const tasks = {
  tracer: { trigger: "agent:tracer", noun: "ticket", file: "ticket.md" },
  review: { trigger: "agent:review", noun: "PR", file: "pull-request.md" },
  // No workflow starts it yet.
  implement: { trigger: "agent:implement", noun: "ticket", file: "ticket.md" },
} as const;
export type TaskName = keyof typeof tasks;

const blocked = "agent:blocked";
const needsHuman = "needs-a-human";
/** Opens everything posted about a run. GitHub does not show it, and it keeps the text out of an agent's input. */
export const statusMarker = "<!-- factory:status -->";
/** The line after it when a review failed. Counting these gives the tries so far. */
const failedTryMarker = "<!-- factory:failed-try -->";
const mostTries = 3;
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
  /** Only on a PR. */
  pullRequest?: PullRequest;
  comments: Written[];
};

export type PullRequest = {
  /** Its id in GraphQL. */
  id: string;
  isDraft: boolean;
  /** The newest commit of the branch it goes into. */
  base: string;
  /** The newest commit of its own branch. */
  head: string;
  /** The name of its own branch. */
  branch: string;
  toDefaultBranch: boolean;
  /** The tickets in this repository that its merge closes. */
  tickets: number[];
};

/** What the later jobs need to know about a claimed PR. The agent has no say in any of it. */
export type ClaimedPullRequest = Omit<PullRequest, "toDefaultBranch"> & {
  /** Whether the App opened it. Nothing is pushed to any other PR. */
  openedByFactory: boolean;
  failedTries: number;
};

type Ticket = { number: number; item: Item };

/** The owner's ids, and the App's bot apart from them: it may write text, but has fewer rights to start a run. */
export type Trust = { owners: number[]; app: number };

type Ended = {
  stage: "publish";
  runUrl: string;
  /** False when the agent's job failed, was cancelled or never started. Then nothing it left behind counts. */
  agentSucceeded: boolean;
  /** As the agent's job handed it over, so its form is not known yet. */
  answer: unknown;
};

// Labels may be missing after a run: the release must not depend on one more read that can fail.
type TicketEnded = Ended & Handover & { task: "tracer" | "implement" };
type ReviewEnded = Ended &
  Evidence &
  Pick<Handover, "commits" | "lintSettingsAreMerged"> & {
    task: "review";
    runId: string;
    /** The PR's. */
    number: number;
    pullRequest: ClaimedPullRequest;
  };

export type Snapshot =
  | {
      stage: "claim";
      task: TaskName;
      item: Item;
      /** Those that the PR closes. */
      tickets?: Ticket[];
      /** None when another run or a schedule started this one: then the item's timeline alone says who did. */
      sender?: number;
      trust: Trust;
    }
  | TicketEnded
  | ReviewEnded;

/** Everything the factory can do. There is no approve and no merge. Later tasks add their kinds from the spec's list. */
export type Action =
  /** The input is all the text an agent may read: file names, and what each holds. */
  | { kind: "claim"; input: Record<string, string>; pullRequest?: ClaimedPullRequest }
  | { kind: "release" }
  | { kind: "addLabel"; label: string }
  | { kind: "removeLabel"; label: string }
  | { kind: "comment"; body: string }
  /** A review that only comments. GitHub refuses all of it for one comment it does not take: then the last body goes. */
  | {
      kind: "review";
      commit: string;
      body: string;
      comments: { path: string; line: number; body: string }[];
      bodyWithoutComments: string;
    }
  /** Takes the draft state off a PR. Carried out only when the review before it was posted. */
  | { kind: "markReady"; id: string }
  /**
   * Puts an agent's commits onto a branch. Of each commit only the files are kept: its message is the one given here, and
   * its author is the App. The branch must be at the start, or must not exist when it is to be a new one.
   */
  | {
      kind: "push";
      branch: string;
      isNew: boolean;
      /** The commit that the first one builds on. */
      start: string;
      commits: { id: string; message: string }[];
      ifPushed: Action[];
      /** When the branch was elsewhere, or GitHub did not take the push. */
      ifNot: Action[];
    }
  /** Asks to merge one branch of this repository into another. */
  | { kind: "openDraftPr"; branch: string; base: string; title: string; body: string };

export function decide(snapshot: Snapshot): Action[] {
  if (snapshot.stage === "claim") return claim(snapshot);
  return snapshot.task === "review" ? publishReview(snapshot) : publishTicket(snapshot);
}

function claim({ task, item, tickets = [], sender, trust }: Extract<Snapshot, { stage: "claim" }>): Action[] {
  const { trigger, noun, file } = tasks[task];
  if (!item.labels.includes(trigger) || item.labels.includes(claimLabel)) return [];

  const comments = trustedComments(item, trust);
  const reason =
    refuseStart(task, item, sender, trust) ??
    refuseText([item, ...comments], noun, trust) ??
    refuseTickets(tickets, trust);
  if (reason)
    return [
      { kind: "removeLabel", label: trigger },
      { kind: "addLabel", label: needsHuman },
      statusComment(`The factory refused this and took the label \`${trigger}\` off. ${reason}`),
    ];

  const input = { [file]: titleAndBody(item), ...commentFiles("", comments, trust) };
  for (const { number, item } of tickets) {
    input[`ticket-${number}.md`] = titleAndBody(item);
    Object.assign(input, commentFiles(`ticket-${number}-`, trustedComments(item, trust), trust));
  }
  const staleLabels = [blocked, needsHuman].filter((label) => item.labels.includes(label));
  return [
    { kind: "claim", input, ...(task === "review" && item.pullRequest && { pullRequest: claimed(item, item.pullRequest, trust) }) },
    ...[trigger, ...staleLabels].map((label): Action => ({ kind: "removeLabel", label })),
  ];
}

function claimed({ author, comments }: Item, pullRequest: PullRequest, trust: Trust): ClaimedPullRequest {
  const { toDefaultBranch, ...facts } = pullRequest;
  const failed = comments.filter(
    ({ author, body }) => author === trust.app && body.startsWith(`${statusMarker}\n${failedTryMarker}\n`),
  );
  return { ...facts, openedByFactory: author === trust.app, failedTries: failed.length };
}

/** Nobody else's comment reaches the agent, so nothing about it can refuse the item either. */
const trustedComments = ({ comments }: Item, trust: Trust) =>
  comments.filter(({ author, body }) => isTrusted(author, trust) && !isStatus(author, body, trust));

const titleAndBody = ({ title, body }: Item) => `# ${title}\n\n${body}\n`;

function commentFiles(prefix: string, comments: Written[], trust: Trust): Record<string, string> {
  const files = comments.map(({ author, body }, index) => [
    `${prefix}comment-${index + 1}-${author === trust.app ? "factory" : "owner"}.md`,
    `${body}\n`,
  ]);
  return Object.fromEntries(files);
}

function refuseStart(task: TaskName, item: Item, sender: number | undefined, trust: Trust): string | undefined {
  // The App's one hand-off so far is the review of a PR that it opened itself: spec, section 6, item 1.
  const handsOff = task === "review" && item.author === trust.app;
  const permitted = handsOff ? [...trust.owners, trust.app] : trust.owners;
  const latest = item.labelled.findLast((event) => event.label === tasks[task].trigger)?.by ?? null;
  const starters = sender === undefined ? [latest] : [latest, sender];
  if (!starters.every((id) => id !== null && permitted.includes(id))) return "Only the owner's label starts a run.";
  if (item.fromAnotherRepository) return "This is a PR from a fork: its branch is not in this repository.";
  if (task === "review" && !item.pullRequest?.toDefaultBranch)
    return "It does not go into the default branch, and a review applies the standards of that branch.";
}

function refuseText(texts: Written[], noun: string, trust: Trust): string | undefined {
  if (!texts.every((text) => text.historyIsWhole))
    return `Its history could not be read whole, so nobody can tell who wrote its text. Open a new ${noun} for this work.`;
  if (!texts.every((text) => [text.author, ...text.editors].every((id) => isTrusted(id, trust))))
    return `An outsider wrote or edited its text. To have this done, write your own ${noun} for it.`;
}

function refuseTickets(tickets: Ticket[], trust: Trust): string | undefined {
  for (const { number, item } of tickets) {
    const reason = refuseText([item, ...trustedComments(item, trust)], "ticket", trust);
    if (reason) return `The cause is ticket #${number}, which this PR closes. ${reason}`;
  }
}

const isTrusted = (id: Id, trust: Trust) => id !== null && (id === trust.app || trust.owners.includes(id));

// Only the App's own comments count: the owner may quote the marker.
const isStatus = (author: Id, body: string, trust: Trust) => author === trust.app && body.startsWith(statusMarker);

/** Whatever the agent wrote goes into the second text, and never into the first. */
function statusComment(text: string, fromAgent?: string): Action {
  const quotation = fromAgent === undefined ? "" : `\n\nFrom the agent:\n\n${quote(fromAgent)}`;
  return { kind: "comment", body: `${statusMarker}\n${text}${quotation}` };
}

const linkTo = (runUrl: string) => `[Open the run](${runUrl})`;

function publishTicket({ runUrl, agentSucceeded, answer, ...handover }: TicketEnded): Action[] {
  const link = linkTo(runUrl);
  const block = (reason: string, fromAgent?: string): Action[] => [
    { kind: "release" },
    { kind: "addLabel", label: blocked },
    statusComment(
      `${reason} The claim on this ticket is released. To try again, put the label \`${tasks[handover.task].trigger}\` back. ${link}`,
      fromAgent,
    ),
  ];
  if (!agentSucceeded) return block("The tracer's run did not succeed.");
  if (!isAnswer(answer)) return block("The agent's answer does not have the required form.");
  if (answer.outcome === "blocked") return block("The agent could not do it.", answer.summary);
  const refusal = refuseCommits(handover, handover.task);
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

/** Posts the verdict, after the agent's fixes are pushed when the PR is the factory's own. */
function publishReview(ended: ReviewEnded): Action[] {
  const { runUrl, agentSucceeded, pullRequest } = ended;
  const link = linkTo(runUrl);
  const review = agentSucceeded ? judge(ended.answer, ended) : { refusal: "The review's run did not succeed." };
  if (!("refusal" in review)) {
    const named = review.findings.flatMap(({ fix }) => fix ?? []);
    const verdict = (fixes: Fixes) => writeReview(review, ended.changedLines, pullRequest, link, fixes);
    return [{ kind: "release" }, ...publishFixes(ended, named, verdict)];
  }

  const failedTries = pullRequest.failedTries + 1;
  const stops = failedTries >= mostTries;
  const next = stops
    ? `That is failed try ${failedTries} on this PR, so the factory stops. Look at the runs first. For one more try,`
    : `That is failed try ${failedTries} of ${mostTries}. To try again,`;
  return [
    { kind: "release" },
    { kind: "addLabel", label: stops ? needsHuman : blocked },
    statusComment(
      `${failedTryMarker}\n${review.refusal} There is no verdict, and the claim is released. ${next} put the label \`${tasks.review.trigger}\` back. ${link}`,
    ),
  ];
}

/** The verdict, whose text depends on where the fixes end up, and the fixes before it. */
function publishFixes(ended: ReviewEnded, named: number[], verdict: (fixes: Fixes) => Action): Action[] {
  const { runUrl, runId, number, commits, lintSettingsAreMerged, changedLines } = ended;
  const { id, isDraft, head: start, branch, openedByFactory } = ended.pullRequest;
  const ready: Action[] = isDraft ? [{ kind: "markReady", id }] : [];
  if (!openedByFactory || commits.length === 0) return [verdict({}), ...ready];
  if (commits === "unreadable") return [verdict({ refusal: { reason: "They could not be read." } }), ...ready];
  const refusal = refuseFixes({ start, commits, lintSettingsAreMerged }, named, changedLines);
  if (refusal) return [verdict({ refusal }), ...ready];

  // Nothing of the agent's message is kept. It could close a ticket, mention someone, name another author, or hold a
  // "[skip ci]", with which GitHub never starts the PR check.
  const fixes = commits.map((commit, index) => ({
    id: commit.id,
    message: `${fixTitle(index + 1, commits.length)}\n\nThe run that made it: ${runUrl}\n`,
  }));
  const link = linkTo(runUrl);
  const fallback = `agent/review-${number}-${runId}`;
  const draft: Action = {
    kind: "openDraftPr",
    branch: fallback,
    base: branch,
    title: `Small corrections from the review of #${number}`,
    body: `The review of #${number} made these on commit ${start.slice(0, 7)}, and they could not go onto the branch of that PR. To take them, merge this into it. To leave them, close this. ${link}`,
  };
  const notice = [
    "The review's fixes could not go onto this branch. Most likely it got another commit during the review.",
    `Look for them in a draft PR from the branch \`${fallback}\`, and merge or close that one.`,
    `For a new review, put the label \`${tasks.review.trigger}\` back. ${link}`,
  ];
  return [
    {
      kind: "push",
      branch,
      isNew: false,
      start,
      commits: fixes,
      ifPushed: [verdict({ place: "on this branch" }), ...ready],
      ifNot: [
        { kind: "push", branch: fallback, isNew: true, start, commits: fixes, ifPushed: [draft], ifNot: [] },
        { kind: "addLabel", label: blocked },
        statusComment(notice.join(" ")),
        verdict({ place: `in the draft PR from \`${fallback}\`` }),
      ],
    },
  ];
}
