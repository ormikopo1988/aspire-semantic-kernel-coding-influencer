// Judges the answer of a review, and writes the verdict that is posted. It reads nothing: run.ts gathers the evidence.
// Spec: docs/factory/spec.md, section 5, "Review".
import { type Action, type ClaimedPullRequest, statusMarker } from "./decide.ts";
import { quote } from "./quote.ts";

/** What a review's answer is held against. None of it comes from the agent's word. */
export type Evidence = {
  /** The standards at the PR's base. Undefined when they could not be read. */
  standards: string | undefined;
  /** What each of the agent's commands printed, as the transcript shows it. */
  toolOutputs: string[];
  /** The lines that the PR adds or edits, by file. Only these can carry a comment. */
  changedLines: Map<string, number[]>;
};

const sections = { standards: "Standards", spec: "Spec" } as const;
type Section = keyof typeof sections;
type Finding = { section: Section; file: string; line: number; text: string };
type Answer = { verdict: "pass" | "findings"; summary: string; findings: Finding[]; missingRules: string[] };

/** The review to post, or why there is no verdict. */
export function judge(
  answer: unknown,
  { standards, toolOutputs, changedLines }: Evidence,
  pullRequest: ClaimedPullRequest,
  link: string,
): Action | { refusal: string } {
  const text = standards?.trim();
  if (!text) return { refusal: "The standards could not be read from the base of this PR." };
  // In one piece and word for word. So the PR's own version of them does not pass for them.
  if (!toolOutputs.some((output) => output.includes(text)))
    return {
      refusal: "The transcript does not show that the agent read `docs/standards.md` in full, so its verdict does not count.",
    };
  if (!isAnswer(answer)) return { refusal: "The agent's answer does not have the required form." };

  const isInline = ({ file, line }: Finding) => changedLines.get(file)?.includes(line) ?? false;
  return {
    kind: "review",
    commit: pullRequest.head,
    body: write(answer, isInline, pullRequest, link),
    comments: answer.findings
      .filter(isInline)
      .map(({ section, file, line, text }) => ({ path: file, line, body: `**${sections[section]}**\n\n${quote(text)}` })),
    bodyWithoutComments: write(answer, () => false, pullRequest, link),
  };
}

function write(
  { findings, summary, missingRules }: Answer,
  isInline: (finding: Finding) => boolean,
  { head, tickets }: ClaimedPullRequest,
  link: string,
): string {
  const spec = tickets.length > 0 ? `Checked against ${tickets.map((number) => `#${number}`).join(", ")}.` : "";
  const noSpec = "The PR closes no ticket, so there was no spec: it was checked against its own description.";
  const about = { standards: "Checked against `docs/standards.md` on the default branch.", spec: spec || noSpec };

  const parts = [
    `${statusMarker}\n**Verdict: ${findings.length === 0 ? "pass" : count(findings.length)}**, for commit ${head.slice(0, 7)}. ${link}`,
    quote(summary),
  ];
  for (const section of Object.keys(sections) as Section[]) {
    const own = findings.filter((finding) => finding.section === section);
    const inline = own.filter(isInline).length;
    parts.push(`### ${sections[section]}`, `${about[section]} ${own.length === 0 ? "Nothing found." : `${count(own.length)}.`}`);
    if (inline > 0) parts.push(`Beside the changed lines: ${inline}.`);
    for (const finding of own.filter((finding) => !isInline(finding)))
      parts.push(quote(`\`${finding.file}:${finding.line}\`: ${finding.text}`));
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

function isFinding(finding: unknown): finding is Finding {
  const { section, file, line, text } = Object(finding);
  return (
    Object.hasOwn(sections, section) &&
    typeof file === "string" &&
    Number.isInteger(line) &&
    line > 0 &&
    typeof text === "string"
  );
}
