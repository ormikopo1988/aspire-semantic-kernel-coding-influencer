// Judges the answer of a review, and writes the verdict that is posted. It reads nothing: run.ts gathers the evidence.
// Spec: docs/factory/spec.md, section 5, "Review".
import type { Refusal } from "./commits.ts";
import { type Action, type ClaimedPullRequest, statusMarker } from "./decide.ts";
import { fixTitle } from "./fixes.ts";
import { quote } from "./quote.ts";

/** What a review's answer is held against. None of it comes from the agent's word. */
export type Evidence = {
  /** The standards at the PR's base. Undefined when they could not be read. */
  standards: string | undefined;
  /** What each of the agent's commands printed, as the transcript shows it. */
  toolOutputs: string[];
  /** The lines that the PR adds or edits, by file. Only these can carry a comment, and only these may be fixed. */
  changedLines: Map<string, number[]>;
};

const sections = { standards: "Standards", spec: "Spec" } as const;
type Section = keyof typeof sections;
/** The fix is the number of the agent's commit for this finding, counted from 1. */
type Finding = { section: Section; file: string; line: number; text: string; fix?: number };
export type Answer = { verdict: "pass" | "findings"; summary: string; findings: Finding[]; missingRules: string[] };

/** What became of the agent's fixes: the place that has their commits, or why they were refused. Empty without fixes. */
export type Fixes = { place?: string; refusal?: Refusal };

/** The agent's answer, or why there is no verdict. */
export function judge(answer: unknown, { standards, toolOutputs }: Evidence): Answer | { refusal: string } {
  const text = standards?.trim();
  if (!text) return { refusal: "The standards could not be read from the base of this PR." };
  // In one piece and word for word. So the PR's own version of them does not pass for them.
  if (!toolOutputs.some((output) => output.includes(text)))
    return {
      refusal: "The transcript does not show that the agent read `docs/standards.md` in full, so its verdict does not count.",
    };
  return isAnswer(answer) ? answer : { refusal: "The agent's answer does not have the required form." };
}

/** The review to post. Only a changed line can carry a comment, so the other findings go into its body. */
export function writeReview(
  answer: Answer,
  changedLines: Evidence["changedLines"],
  pullRequest: ClaimedPullRequest,
  link: string,
  fixes: Fixes,
): Action {
  const isInline = ({ file, line }: Finding) => changedLines.get(file)?.includes(line) ?? false;
  return {
    kind: "review",
    commit: pullRequest.head,
    body: write(answer, isInline, pullRequest, link, fixes),
    comments: answer.findings.filter(isInline).map((finding) => ({
      path: finding.file,
      line: finding.line,
      body: `**${sections[finding.section]}**\n\n${quote(finding.text)}${fixNote(finding, answer, fixes)}`,
    })),
    bodyWithoutComments: write(answer, () => false, pullRequest, link, fixes),
  };
}

const countFixes = ({ findings }: Answer) => findings.filter(({ fix }) => fix !== undefined).length;

function fixNote({ fix }: Finding, answer: Answer, { place }: Fixes): string {
  if (fix === undefined || !place) return "";
  return `\n\nFixed by the commit \`${fixTitle(fix, countFixes(answer))}\` ${place}.`;
}

function write(
  answer: Answer,
  isInline: (finding: Finding) => boolean,
  { head, tickets }: ClaimedPullRequest,
  link: string,
  fixes: Fixes,
): string {
  const { findings, summary, missingRules } = answer;
  const spec = tickets.length > 0 ? `Checked against ${tickets.map((number) => `#${number}`).join(", ")}.` : "";
  const noSpec = "The PR closes no ticket, so there was no spec: it was checked against its own description.";
  const about = { standards: "Checked against `docs/standards.md` on the default branch.", spec: spec || noSpec };

  const verdict = findings.length === 0 ? "pass" : count(findings.length);
  const fixed = fixes.place ? `, ${countFixes(answer)} of them fixed` : "";
  const parts = [
    `${statusMarker}\n**Verdict: ${verdict}${fixed}**, for commit ${head.slice(0, 7)}. ${link}`,
    quote(summary),
  ];
  for (const section of Object.keys(sections) as Section[]) {
    const own = findings.filter((finding) => finding.section === section);
    const inline = own.filter(isInline).length;
    parts.push(`### ${sections[section]}`, `${about[section]} ${own.length === 0 ? "Nothing found." : `${count(own.length)}.`}`);
    if (inline > 0) parts.push(`Beside the changed lines: ${inline}.`);
    for (const finding of own.filter((finding) => !isInline(finding)))
      parts.push(quote(`\`${finding.file}:${finding.line}\`: ${finding.text}`) + fixNote(finding, answer, fixes));
  }
  if (fixes.refusal) {
    const { reason, shown } = fixes.refusal;
    parts.push("### Refused fixes", `The agent also made commits, and the factory pushed none of them. ${reason}`);
    if (shown) parts.push(quote(shown));
  }
  if (missingRules.length > 0) parts.push("### Missing rules", ...missingRules.map(quote));
  return parts.join("\n\n");
}

const count = (findings: number) => `${findings} ${findings === 1 ? "finding" : "findings"}`;

function isAnswer(answer: unknown): answer is Answer {
  const { verdict, summary, findings, missingRules } = Object(answer);
  return (
    typeof summary === "string" &&
    Array.isArray(findings) &&
    findings.every(isFinding) &&
    // The verdict says the same as the list, or one of the two is wrong.
    verdict === (findings.length === 0 ? "pass" : "findings") &&
    Array.isArray(missingRules) &&
    missingRules.every((rule) => typeof rule === "string")
  );
}

const isCount = (value: unknown) => Number.isInteger(value) && Number(value) > 0;

function isFinding(finding: unknown): finding is Finding {
  const { section, file, line, text, fix } = Object(finding);
  return (
    Object.hasOwn(sections, section) &&
    typeof file === "string" &&
    isCount(line) &&
    typeof text === "string" &&
    (fix === undefined || isCount(fix))
  );
}
