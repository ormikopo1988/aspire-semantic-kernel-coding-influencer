// Judges which paths implement may change: product code only where tests have proven themselves.
// Only the owner opens an area, in zones.json. This file reads nothing. Spec: docs/factory/spec.md, section 4, "Zones".

export type Area = {
  state: "tests first" | "open";
  /** A test ticket for this area may change these as well, so that its tests can replace a client. */
  seamFiles: string[];
  /** These open with the area, and not before. */
  otherFiles: string[];
};
/** The content of zones.json. Its areas go by the name in their label, "area:<name>". */
export type Zones = { areas: Record<string, Area> };

const areaLabel = "area:";
const csharpAreas = ["github-plugin", "writer-session", "writer-app", "memory-service"];

// Without regard to capitals, so that no other spelling of a product path passes for something else.
const productFolder = /^src(\/|$)/i;
/** What sets up the .NET projects. The last two reach every project below them. */
const projectFile = /\.(csproj|props|targets)$/i;

// What is allowed, on the other hand, is allowed in this spelling only.
const testFiles = /^src\/ChatApp\.(Tests\/|Client\/(src\/.*\.test\.tsx?$|tests\/))/;
/** The frontend's tools and packages. The lint move and the first frontend tests need them before chat-ui is open. */
const frontendTools = [".eslintrc.cjs", "eslint.config.js", "package.json", "package-lock.json", "vitest.config.ts"].map(
  (name) => `src/ChatApp.Client/${name}`,
);

/** Gives a judge of single paths, which says why one may not change. It refuses every path when it lacks the facts. */
export function zoneJudge(zones: unknown, labels: string[] | undefined): (path: string) => string | undefined {
  if (!isZones(zones)) return () => "The list of open areas, `factory/zones.json`, could not be read.";
  if (!labels) return () => "The ticket's labels, which name its area, could not be read.";

  const areas = new Map(Object.entries(zones.areas));
  const isOpen = (name: string) => areas.get(name)?.state === "open";
  const own = labels.filter((label) => label.startsWith(areaLabel)).map((label) => label.slice(areaLabel.length));
  const isTestTicket = !own.every(isOpen);
  const seamFiles = own.length === 1 ? (areas.get(own[0]!)?.seamFiles ?? []) : [];
  const openFiles = [...areas.values()]
    .filter(({ state }) => state === "open")
    .flatMap((area) => [...area.seamFiles, ...area.otherFiles]);
  const projectsAreOpen = csharpAreas.every(isOpen);

  return (path) => {
    if (testFiles.test(path) || frontendTools.includes(path)) return;
    const isProject = projectFile.test(path);
    if (!isProject && !productFolder.test(path)) return;
    if (isProject && !projectsAreOpen)
      return "They change a project file, and those stay closed until all four C# areas are open.";
    if (isTestTicket) {
      if (seamFiles.includes(path)) return;
      return own.length === 1
        ? "The ticket's area has no proven tests yet, so they may change tests and that area's seam files, and nothing else in the product."
        : "The ticket has more than one area label, and not all of those areas are open. A ticket for tests names one area.";
    }
    if (!isProject && !openFiles.includes(path)) return "They change product code outside every open area.";
  };
}

function isZones(zones: unknown): zones is Zones {
  const areas = Object(zones).areas;
  const isList = (value: unknown) => Array.isArray(value) && value.every((entry) => typeof entry === "string");
  return (
    typeof areas === "object" &&
    areas !== null &&
    Object.values(areas).every((area) => {
      const { state, seamFiles, otherFiles } = Object(area);
      return (state === "open" || state === "tests first") && isList(seamFiles) && isList(otherFiles);
    })
  );
}
