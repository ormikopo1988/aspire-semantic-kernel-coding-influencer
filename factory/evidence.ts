// Takes out of the transcript and out of GitHub's comparison what verdict.ts holds a review's answer against.

type Block = { type: string; content?: string | { text?: string }[] };

/** What each of the agent's commands printed. The transcript holds one event of the harness per line. */
export function readToolOutputs(transcript: string): string[] {
  const events = transcript.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const contents = events.filter((event) => event.type === "user").map((event) => event.message.content);
  const blocks = contents.flatMap((content): Block[] => (Array.isArray(content) ? content : []));
  return blocks
    .filter((block) => block.type === "tool_result")
    .map(({ content = "" }) => (typeof content === "string" ? content : content.map(({ text }) => text ?? "").join("")));
}

/** The lines that each file's patch adds. GitHub leaves the patch out for a binary file and for a very long one. */
export function readChangedLines(files: { filename: string; patch?: string }[]): Map<string, number[]> {
  return new Map(files.map(({ filename, patch = "" }) => [filename, addedLines(patch)]));
}

function addedLines(patch: string): number[] {
  const added: number[] = [];
  let line = 0;
  for (const row of patch.split("\n")) {
    const hunk = /^@@ -\S+ \+(\d+)/.exec(row);
    if (hunk) line = Number(hunk[1]);
    else if (row.startsWith("+")) added.push(line++);
    else if (row.startsWith(" ")) line++;
  }
  return added;
}
