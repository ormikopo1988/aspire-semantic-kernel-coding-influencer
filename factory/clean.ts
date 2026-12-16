// Takes secrets out of text that becomes public: anyone with read access can download an artifact.
// It removes the secrets it is given and known key formats, not every possible secret. Spec: docs/factory/spec.md, section 6.

const formats: Record<string, RegExp> = {
  // A cut-off key has no end line. In a transcript the line breaks are escaped, sometimes twice.
  "private key": /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[A-Za-z0-9+/=\s]|\\+[nr])*(?:-----END [A-Z ]*PRIVATE KEY-----)?/g,
  "model key": /sk-(?:ant|proj|svcacct)-[\w-]{10,}|sk-[A-Za-z0-9]{32,}/g,
  "GitHub token": /gh[pousr]_[\w.-]{20,}|github_pat_\w{20,}/g,
  "npm token": /npm_[A-Za-z0-9]{30,}/g,
  "AWS key": /(?:AKIA|ASIA)[A-Z0-9]{16}/g,
  "Azure key": /(?<=(?:AccountKey|SharedAccessKey|sig)=)[\w+/%=-]{20,}/g,
  "signed token": /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g,
  "password in an address": /(?<=:\/\/[^\s:@/"\\]*:)[^\s@/"\\]+(?=@)/g,
};

export function clean(text: string, secrets: string[]): string {
  let cleaned = text;
  for (const secret of secrets) cleaned = cleaned.replaceAll(secret, "[removed: known secret]");
  for (const [name, format] of Object.entries(formats)) cleaned = cleaned.replace(format, `[removed: ${name}]`);
  return cleaned;
}

/** Cleans text that holds one JSON value per line. Throws when a secret may be left: then publish nothing. */
export function cleanLines(text: string, secrets: string[]): string {
  const lines = text.split("\n").filter((line) => line.trim());
  return lines.map((line) => `${cleanLine(line, secrets)}\n`).join("");
}

function cleanLine(line: string, secrets: string[]): string {
  const cleaned = clean(line, secrets);
  let value: unknown;
  try {
    value = JSON.parse(cleaned);
  } catch {
    // A stopped harness leaves half a line, and what cannot be read cannot be checked.
    return '{"type":"factory","note":"A line that is not whole was left out here."}';
  }
  // JSON escapes can hide a secret from the formats above, so check what a reader decodes as well.
  for (const decoded of strings(value))
    if (clean(decoded, secrets) !== decoded)
      throw new Error("A secret is left after cleaning, so nothing is published. Fix: teach factory/clean.ts its form.");
  return cleaned;
}

function* strings(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (value && typeof value === "object")
    for (const [key, child] of Object.entries(value)) {
      yield key;
      yield* strings(child);
    }
}
