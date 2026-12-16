// The checks of the commit hook, factory/hooks/pre-commit. They run on a copy of what is staged, so that changes which
// are not staged can neither hide a fault nor add one. Budget: 10 seconds, so only what is fast, and only for the parts
// that the commit changes. Spec: docs/factory/spec.md, section 4.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { split } from "./repository.ts";
import { judgeSizes } from "./source.ts";
import { runChecks, type Check } from "./umbrella.ts";

const root = join(import.meta.dirname, "..");
const frontend = "src/ChatApp.Client";

// With the environment that git gives its hooks: it names the index of this commit.
const git = (args: string[], input = "") => execFileSync("git", args, { cwd: root, input, encoding: "utf8" });

const changed = split(git(["diff", "--cached", "--name-only", "--no-renames", "-z"]));
const present = split(git(["diff", "--cached", "--name-only", "--no-renames", "-z", "--diff-filter=d"]));
const csharp = present.filter((path) => path.endsWith(".cs"));
// Git reads one path a line, so a name with a line break is left to the umbrella.
const measured = present.filter((path) => !path.includes("\n"));
const bytes = git(["cat-file", "--batch-check=%(objectsize)"], measured.map((path) => `:${path}\n`).join("")).split("\n");
const large = judgeSizes(measured.map((path, index) => ({ path, bytes: Number(bytes[index]) })));
const folders = ["factory", frontend].filter((folder) => changed.some((path) => path.startsWith(`${folder}/`)));

const again = 'then stage it with "git add". This hook reads what is staged, not the files as they are now.';
const checks: Check[] = [];
if (large.length > 0)
  checks.push({
    id: "file-size",
    what: "No staged source file is over 5,000 tokens",
    quick: true,
    find: () => large.map(({ output, fix }) => ({ output, fix: `${fix}, ${again}` })),
  });
if (csharp.length > 0)
  checks.push({
    id: "format-csharp",
    what: "The staged C# files are formatted",
    quick: true,
    // As a folder of files, without the solution, which takes too long to load. The umbrella checks more than whitespace.
    command: ["dotnet", "format", "whitespace", ".", "--folder", "--verify-no-changes", "--exclude", `${frontend}/`],
    fix: `dotnet format src/ChatApp.sln, ${again}`,
  });
if (folders.includes("factory"))
  checks.push({
    id: "types-factory",
    what: "The factory's TypeScript has no type errors",
    quick: true,
    folder: "factory",
    command: ["node", "node_modules/typescript/bin/tsc"],
    fix: `correct the type errors above, ${again}`,
  });
if (folders.includes(frontend))
  checks.push(
    {
      id: "types-frontend",
      what: "The frontend's TypeScript has no type errors",
      quick: true,
      folder: frontend,
      // Not --build, which would leave its notes about this copy in the real node_modules.
      command: [
        ...(["node", "node_modules/typescript/bin/tsc", "--project", "tsconfig.app.json"] as const),
        ...["--composite", "false", "--incremental", "false", "--tsBuildInfoFile", "null"],
      ],
      fix: `correct the type errors above, ${again}`,
    },
    {
      id: "format-frontend",
      what: "Prettier finds nothing to change in the frontend",
      quick: true,
      folder: frontend,
      command: ["node", "node_modules/prettier/bin/prettier.cjs", "--check", "src"],
      fix: `npm run format --prefix ${frontend}, ${again}`,
    },
  );

if (!existsSync(join(root, "factory", "node_modules"))) {
  console.error("FAILED: the npm packages of the factory, which the commit hook needs, are not installed here.");
  console.error("Fix: npm ci --prefix factory");
  process.exitCode = 1;
} else if (checks.length > 0) {
  const copy = mkdtempSync(join(tmpdir(), "factory-staged-"));
  const links: string[] = [];
  try {
    const needed = split(git(["ls-files", "-z", "--", ".editorconfig", "global.json", ...folders]));
    git(["checkout-index", "-z", "--stdin", `--prefix=${copy}/`], [...needed, ...csharp].join("\0"));
    for (const folder of folders) {
      const packages = join(root, folder, "node_modules");
      const link = join(copy, folder, "node_modules");
      if (!existsSync(packages)) continue;
      symlinkSync(packages, link, "junction");
      links.push(link);
    }
    const failed = await runChecks(checks, copy);
    if (failed.length > 0) {
      console.error(`Nothing was committed: ${failed.join(", ")} failed.`);
      process.exitCode = 1;
    }
  } finally {
    // First the links by themselves, so that nothing can follow one into the real packages.
    for (const link of links) unlinkSync(link);
    rmSync(copy, { recursive: true, maxRetries: 5 });
  }
}
