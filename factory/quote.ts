// Makes text that an agent wrote fit to be posted under the App's name. Spec: docs/factory/spec.md, section 6, item 7.

const longest = 2000;
/** A character of no width. Inside a word, it stops GitHub from reading the word as a mention or a keyword. */
const breaker = "​";

/** The text as a quotation, without HTML comments, and with every mention and every closing keyword broken. */
export function quote(text: string): string {
  const short = text.length > longest ? `${text.slice(0, longest)} [cut off]` : text;
  // The comments go first, since taking one out can put any of the others together.
  const harmless = short
    .replace(/<!--[^]*?(?:-->|$)/g, "")
    .replace(/&(?=#|\w+;)/g, "&amp;") // GitHub reads &#64; as @.
    .replace(/<(?=[!?])/g, "&lt;") // Other markup that GitHub does not show.
    .replaceAll("@", `@${breaker}`)
    // Not \b, for which an underscore is a letter: GitHub shows _Fixes_ as a word of its own.
    .replace(/(?<![a-z])([cfr])(lose[sd]?|ix(?:e[sd])?|esolve[sd]?)(?![a-z])/gi, `$1${breaker}$2`);
  return harmless.replace(/^/, "> ").replace(/\r\n|\r|\n/g, "\n> ");
}
