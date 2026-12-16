// Every check of this repository in one command: npm run check --prefix factory -- [--list | --quick | <id>...]
// It prints only failures, each with its fix. Spec: docs/factory/spec.md, section 4. The PR check runs it too.
// In a fresh checkout, first: npm ci --prefix factory, and npm ci --prefix src/ChatApp.Client
import { join } from "node:path";
import { vulnerablePackages } from "./packages.ts";
import { largeFiles, switchedOffTests } from "./source.ts";
import { umbrella, type Check } from "./umbrella.ts";

const frontend = "src/ChatApp.Client";
const quietly = ["--nologo", "--verbosity", "quiet", "-consoleLoggerParameters:ErrorsOnly"];

const checks: Check[] = [
  { id: "file-size", what: "No source file is over 5,000 tokens", quick: true, find: largeFiles },
  { id: "skipped-tests", what: "No test is skipped or focused", quick: true, find: switchedOffTests },
  {
    id: "types-factory",
    what: "The factory's TypeScript has no type errors",
    quick: true,
    folder: "factory",
    command: ["node", "node_modules/typescript/bin/tsc"],
    fix: "correct the type errors above.",
  },
  {
    id: "tests-factory",
    what: "The factory's tests pass",
    quick: false,
    folder: "factory",
    command: ["node", "node_modules/vitest/vitest.mjs", "run", "--reporter", "minimal"],
    fix: "correct the code, or the test if the test is wrong.",
  },
  {
    id: "types-frontend",
    what: "The frontend's TypeScript has no type errors",
    quick: true,
    folder: frontend,
    command: ["node", "node_modules/typescript/bin/tsc", "--build"],
    fix: "correct the type errors above.",
  },
  {
    id: "format-frontend",
    what: "Prettier finds nothing to change in the frontend",
    quick: true,
    folder: frontend,
    command: ["node", "node_modules/prettier/bin/prettier.cjs", "--check", "src"],
    fix: `npm run format --prefix ${frontend}`,
  },
  {
    id: "build-frontend",
    what: "Vite builds the frontend",
    quick: true,
    folder: frontend,
    command: ["node", "node_modules/vite/bin/vite.js", "build"],
    fix: "correct the error above.",
  },
  // In one lane, because they write to the same obj folders.
  {
    id: "build-dotnet",
    what: "Every .NET project compiles without a warning",
    quick: true,
    lane: "dotnet",
    command: ["dotnet", "build", "src/ChatApp.sln", ...quietly],
    fix: "correct the errors above. A warning counts as an error here: correct its cause, and do not silence it.",
  },
  {
    id: "vulnerable-packages",
    what: "Every package with a known vulnerability is in ratchets/vulnerable-packages.txt, and the list got no longer",
    quick: true,
    lane: "dotnet",
    find: vulnerablePackages,
  },
  {
    id: "tests-dotnet",
    what: "The .NET tests pass",
    quick: true,
    lane: "dotnet",
    // The logger says why a test failed. At the quiet level it would only name the test.
    command: ["dotnet", "test", "src/ChatApp.sln", ...quietly, "--logger", "console;verbosity=minimal"],
    fix: "correct the code, or the test if the test is wrong.",
  },
  {
    id: "format-csharp",
    what: "dotnet format finds nothing to change in the C# code",
    quick: false,
    lane: "dotnet",
    // Never with --no-restore: it then passes on a solution that is not restored, without having loaded it.
    command: ["dotnet", "format", "src/ChatApp.sln", "--verify-no-changes"],
    fix: "dotnet format src/ChatApp.sln",
  },
];

process.exitCode = await umbrella(process.argv.slice(2), checks, join(import.meta.dirname, ".."));
