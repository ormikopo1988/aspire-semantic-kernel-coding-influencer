// The ratchet of vulnerable packages. Every restore asks NuGet for the known advisories about the packages that a project
// names, and leaves the answer in obj/project.assets.json. Spec: docs/factory/spec.md, section 4.
// https://learn.microsoft.com/nuget/concepts/auditing-packages
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { ratchet } from "./ratchet.ts";
import { files } from "./repository.ts";
import type { Finding } from "./umbrella.ts";

const solution = "src/ChatApp.sln";
const askAgain = `dotnet restore ${solution} --force`;
const codes = ["NU1901", "NU1902", "NU1903", "NU1904"];

/** The parts of project.assets.json that are used here. */
type Assets = {
  logs?: { code: string; message: string; libraryId?: string }[];
  project: {
    restore: {
      warningProperties?: { noWarn?: string[] };
      restoreAuditProperties?: { enableAudit?: string; auditLevel?: string; suppressedAdvisories?: object };
    };
    frameworks: Record<string, { dependencies?: Record<string, { noWarn?: string[] }> }>;
  };
};

export async function vulnerablePackages(root: string): Promise<Finding[]> {
  try {
    await promisify(execFile)("dotnet", ["restore", solution, "--verbosity", "quiet"], { cwd: root });
  } catch (error) {
    const { stdout, message } = error as { stdout?: string; message: string };
    const fix = "correct the error above. The restore needs the .NET SDK, and the network for what is not here yet.";
    return [{ output: stdout?.trim() || message, fix }];
  }
  const { found, problems } = readAudits(root);
  if (problems.length > 0) return problems;
  const repair =
    "raise the package to a version that its advisory lists as patched. An advisory can be newer than your change: then the " +
    `raise is a change of its own. The last restore may know fewer advisories than the PR check. To ask again: ${askAgain}`;
  return ratchet(root, "vulnerable-packages", found, repair);
}

/** What the last restore found, and what kept it from finding everything. */
export function readAudits(root: string): { found: string[]; problems: Finding[] } {
  const found = new Set<string>();
  const problems: Finding[] = [];
  for (const project of files(root).filter((path) => path.endsWith(".csproj"))) {
    const record = join(root, dirname(project), "obj", "project.assets.json");
    if (!existsSync(record)) {
      const output = `Nothing restores ${project}, so nobody knows whether its packages are vulnerable.`;
      problems.push({ output, fix: `dotnet sln ${solution} add ${project}` });
      continue;
    }
    const { logs = [], project: settings } = JSON.parse(readFileSync(record, "utf8")) as Assets;
    const setting = hidingSetting(settings);
    if (setting)
      problems.push({
        output: `${project} hides vulnerable packages with ${setting}.`,
        fix: `take ${setting} out of the project, or out of the Directory.Build file above it.`,
      });
    for (const { code, message, libraryId } of logs) {
      if (code === "NU1900") problems.push({ output: `${project}: ${message}`, fix: `with the network on: ${askAgain}` });
      // Some packages carry the system in their name, and one list serves every system.
      const name = libraryId?.replace(/\.(win|osx|linux|linux-musl)-(x64|x86|arm|arm64)$/, "");
      if (codes.includes(code)) found.add(`${name} ${message.match(/https:\S+/)?.[0]}`);
    }
  }
  return { found: [...found].sort(), problems };
}

/** The setting that keeps the audit of a project from reporting everything. */
function hidingSetting({ restore, frameworks }: Assets["project"]): string | undefined {
  const { enableAudit, auditLevel, suppressedAdvisories } = restore.restoreAuditProperties ?? {};
  if (enableAudit !== "true") return "NuGetAudit";
  if (auditLevel !== "low") return "NuGetAuditLevel";
  if (suppressedAdvisories) return "NuGetAuditSuppress";
  const packages = Object.values(frameworks).flatMap(({ dependencies }) => Object.values(dependencies ?? {}));
  const silenced = [restore.warningProperties ?? {}, ...packages].flatMap(({ noWarn }) => noWarn ?? []);
  return silenced.some((code) => codes.includes(code)) ? "a NoWarn for NU1901 to NU1904" : undefined;
}
