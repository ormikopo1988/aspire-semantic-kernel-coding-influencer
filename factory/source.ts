// Rules about the source text that no other tool here checks. Spec: docs/factory/spec.md, section 4.
import { readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { files } from "./repository.ts";
import type { Finding } from "./umbrella.ts";

/** Tests that may stay off, each with its reason: "<path>: <the line of code, without the space around it>". */
const allowedOff: Record<string, string> = {};

const languages = [
  {
    isTest: (path: string) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(path),
    off: /\.\s*(?:only|skip|skipIf|runIf|todo|fails)\b|\b(?:only|skip|todo|fails)\s*:\s*true\b|(?<![.\w])skip\s*\(/g,
  },
  {
    isTest: (path: string, text: string) => path.endsWith(".cs") && /\b(?:Fact|Theory|Xunit)\b/.test(text),
    off: /\bSkip(?:When|Unless)?\s*=(?!=)|\bExplicit\s*=\s*true\b|\bAssert\s*\.\s*Skip/g,
  },
];

/** Finds the tests that a run leaves out, or that make it leave out others. */
export function switchedOffTests(root: string, allowed = allowedOff): Finding[] {
  const needless = new Set(Object.keys(allowed));
  const off = new Set<string>();
  for (const path of files(root).filter((path) => /\.([cm]?[jt]sx?|cs)$/.test(path))) {
    const text = readFileSync(join(root, path), "utf8");
    for (const { index } of text.matchAll(languages.find(({ isTest }) => isTest(path, text))?.off ?? /$^/g)) {
      const line = text.slice(0, index).split("\n").length;
      const code = text.split("\n")[line - 1]!.trim();
      if (`${path}: ${code}` in allowed) needless.delete(`${path}: ${code}`);
      else off.add(`${path}:${line}: ${code}`);
    }
  }
  const findings: Finding[] = [];
  if (off.size > 0)
    findings.push({
      output: `Tests that do not run, or that keep others from running:\n${[...off].join("\n")}`,
      fix: 'switch them on and make them pass. Only the owner may allow an exception, with its reason, in "allowedOff" in factory/source.ts.',
    });
  if (needless.size > 0)
    findings.push({
      output: `Exceptions for tests that are not switched off:\n${[...needless].join("\n")}`,
      fix: 'delete them from "allowedOff" in factory/source.ts.',
    });
  return findings;
}

/** The most that an agent should have to read to change one thing. A token is about 4 bytes. */
const tokenLimit = 5_000;
const tokens = (bytes: number) => Math.ceil(bytes / 4);

/** Written by a tool, not text, somebody else's code, or a document that people read in parts. */
const mayBeLarge = (path: string) =>
  basename(path) === "package-lock.json" ||
  /\.(png|jpe?g|gif|ico|svg|webp|pdf)$/i.test(path) ||
  path.includes("/wwwroot/lib/") ||
  path.startsWith("docs/");

/** Judges files by their size, wherever the caller has it from. */
export function judgeSizes(sizes: { path: string; bytes: number }[]): Finding[] {
  const large = sizes.filter(({ path, bytes }) => tokens(bytes) > tokenLimit && !mayBeLarge(path));
  if (large.length === 0) return [];
  const lines = large.map(({ path, bytes }) => `${path}: ${tokens(bytes).toLocaleString("en")} tokens`);
  return [
    {
      output: `Files over ${tokenLimit.toLocaleString("en")} tokens, at 4 bytes each:\n${lines.join("\n")}`,
      fix: "split each into files that have one job each, and that a reader can understand on their own",
    },
  ];
}

export const largeFiles = (root: string) =>
  judgeSizes(files(root).map((path) => ({ path, bytes: statSync(join(root, path)).size })));
