// Runs checks at the same time, past every failure to the end, and prints only what failed, each with its fix.
// The checks themselves are in check.ts, and those of the commit hook in staged.ts.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import { parseArgs } from "node:util";

export type Check = {
  id: string;
  /** What is true when it passes, for the list. */
  what: string;
  /** Belongs to the quick tier. */
  quick: boolean;
  /** Checks of one lane run one after another, in the order of the list. Others run beside each other. */
  lane?: string;
  /** Where it runs, from the root. */
  folder?: string;
  /** A program and its arguments, without a shell. "node" is the Node.js that runs this. */
  command: [program: string, ...args: string[]];
  fix: string;
};

const options = { list: { type: "boolean" }, quick: { type: "boolean" } } as const;
// npm takes every option before the two dashes for itself.
const self = "npm run check --prefix factory --";

/** The command itself. Gives its exit code: 1 when a check failed, 2 when the arguments are wrong. */
export async function umbrella(args: string[], checks: Check[], root: string): Promise<number> {
  const started = Date.now();
  let chosen: Check[];
  try {
    const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
    if (values.list) {
      const width = Math.max(...checks.map(({ id }) => id.length));
      for (const { id, quick, what } of checks) console.log(`${id.padEnd(width)}  ${quick ? "[quick] " : ""}${what}`);
      return 0;
    }
    chosen = choose(values.quick ?? false, positionals, checks);
  } catch (error) {
    const ids = checks.map(({ id }) => id).join(", ");
    console.error(`FAILED: ${(error as Error).message}`);
    console.error(`Fix: ${self} [--list | --quick | <id>...], with these ids: ${ids}`);
    return 2;
  }

  const failed = await runChecks(chosen, root);
  const count = `${chosen.length} ${chosen.length === 1 ? "check" : "checks"}`;
  if (failed.length === 0) console.log(`OK: ${count} passed in ${seconds(started)}.`);
  else console.error(`${failed.length} of ${count} failed. Run them again with: ${self} ${failed.join(" ")}`);
  return failed.length === 0 ? 0 : 1;
}

function choose(quick: boolean, ids: string[], checks: Check[]): Check[] {
  if (quick && ids.length > 0) throw new Error("--quick chooses the checks itself, so it takes no ids.");
  for (const id of ids) if (!checks.some((check) => check.id === id)) throw new Error(`There is no check "${id}".`);
  if (quick) return checks.filter((check) => check.quick);
  return ids.length > 0 ? checks.filter(({ id }) => ids.includes(id)) : checks;
}

/** Runs the checks and gives the ids of those that failed. */
export async function runChecks(checks: Check[], root: string): Promise<string[]> {
  const failed: string[] = [];
  const lanes = Map.groupBy(checks, (check) => check.lane ?? check.id);
  const runLane = async (lane: Check[]) => {
    for (const check of lane) {
      const started = Date.now();
      const failure = await run(check, root);
      if (!failure) continue;
      failed.push(check.id);
      console.error(`FAILED: ${check.id} (${seconds(started)})\n${failure.output.trim()}\nFix: ${failure.fix}\n`);
    }
  };
  await Promise.all([...lanes.values()].map(runLane));
  return failed;
}

const seconds = (started: number) => `${Math.round((Date.now() - started) / 1000)} s`;

async function run(check: Check, root: string): Promise<{ output: string; fix: string } | undefined> {
  const { command, folder = ".", fix } = check;
  const [program, ...args] = command;
  const cwd = join(root, folder);
  if (args[0]?.startsWith("node_modules/") && !existsSync(join(cwd, "node_modules")))
    return { output: `The npm packages of ${folder} are not installed.`, fix: `npm ci --prefix ${folder}` };

  const child = spawn(program === "node" ? process.execPath : program, args, {
    cwd,
    env: { ...process.env, NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (output += text));
  try {
    const code = await new Promise((done, failed) => child.on("close", done).on("error", failed));
    // With paths from the root. The hook checks a copy in another folder, which is gone when somebody reads this.
    return code === 0 ? undefined : { output: output.replaceAll(root + sep, ""), fix };
  } catch (error) {
    return {
      output: `${program} could not be started: ${(error as Error).message}`,
      fix: `install ${program}, and check that it is on the PATH. README.md lists what this repository needs.`,
    };
  }
}
