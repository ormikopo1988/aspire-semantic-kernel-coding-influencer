// What NuGet's own record of a restore says about vulnerable packages. The records here have the form that SDK 10 writes.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { readAudits } from "./packages.ts";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "factory-packages-"));
  execFileSync("git", ["init", "--quiet", "--template="], { cwd: root });
  writeFileSync(join(root, ".gitignore"), "obj/\n");
});
afterEach(() => rmSync(root, { recursive: true, maxRetries: 5 }));

const advisory = (id: string) => `https://github.com/advisories/${id}`;
const warning = (name: string, id: string) => ({
  code: "NU1903",
  level: "Warning",
  message: `Package '${name}' 1.0.0 has a known high severity vulnerability, ${advisory(id)}`,
  libraryId: name,
});
const audit = { enableAudit: "true", auditLevel: "low", auditMode: "direct" };

/** Plants a project, and the record of its restore unless that is missing. */
function plant(name: string, record?: { logs?: object[]; restore?: object; dependencies?: object }): void {
  mkdirSync(join(root, "src", name, "obj"), { recursive: true });
  writeFileSync(join(root, "src", name, `${name}.csproj`), "<Project />");
  if (!record) return;
  const restore = { warningProperties: { allWarningsAsErrors: true }, restoreAuditProperties: audit, ...record.restore };
  const project = { restore, frameworks: { "net9.0": { dependencies: record.dependencies ?? {} } } };
  writeFileSync(join(root, "src", name, "obj", "project.assets.json"), JSON.stringify({ project, logs: record.logs }));
}

test("each package and advisory is found once, with the same name on every system", () => {
  plant("A", { logs: [warning("Json", "GHSA-1"), warning("Json", "GHSA-2"), warning("Dashboard.win-x64", "GHSA-3")] });
  plant("B", { logs: [warning("Json", "GHSA-1"), warning("Dashboard.linux-musl-arm64", "GHSA-3")] });
  plant("C", { logs: [{ code: "NU1603", level: "Warning", message: "Something else" }] });
  plant("D", {});
  expect(readAudits(root)).toEqual({
    found: [`Dashboard ${advisory("GHSA-3")}`, `Json ${advisory("GHSA-1")}`, `Json ${advisory("GHSA-2")}`],
    problems: [],
  });
});

test.for<[string, Parameters<typeof plant>[1], RegExp]>([
  ["an audit that is off", { restore: { restoreAuditProperties: { ...audit, enableAudit: "false" } } }, /NuGetAudit\b/],
  ["a higher level", { restore: { restoreAuditProperties: { ...audit, auditLevel: "high" } } }, /NuGetAuditLevel/],
  [
    "a suppressed advisory",
    { restore: { restoreAuditProperties: { ...audit, suppressedAdvisories: { [advisory("GHSA-1")]: null } } } },
    /NuGetAuditSuppress/,
  ],
  ["a silenced code", { restore: { warningProperties: { noWarn: ["CS1591", "NU1903"] } } }, /NoWarn/],
  ["a code silenced for one package", { dependencies: { Json: { noWarn: ["NU1903"] } } }, /NoWarn/],
])("a project that hides vulnerable packages is reported: %s", ([, record, setting]) => {
  plant("A", record);
  expect(readAudits(root).problems).toMatchObject([
    { output: expect.stringContaining("src/A/A.csproj"), fix: expect.stringMatching(setting) },
  ]);
});

test("a restore that could not reach the advisories is reported, since it finds nothing", () => {
  plant("A", { logs: [{ code: "NU1900", level: "Warning", message: "Unable to load the service index." }] });
  expect(readAudits(root).problems).toMatchObject([
    { output: expect.stringContaining("service index"), fix: expect.stringContaining("dotnet restore src/ChatApp.sln --force") },
  ]);
});

test("a project that the solution leaves out is reported, since nothing restores it", () => {
  plant("A");
  expect(readAudits(root).problems).toMatchObject([
    { output: expect.stringContaining("src/A/A.csproj"), fix: "dotnet sln src/ChatApp.sln add src/A/A.csproj" },
  ]);
});
