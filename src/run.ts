import path from "node:path";
import { inspect, parseArgs } from "node:util";

import pkg from "../package.json" with { type: "json" };
import { scanDependencyTotals, totalsToSlices } from "./deps";
import { countOf, formatBytes, shouldUseColor } from "./format";
import {
  DEFAULT_GROW,
  type KeyInput,
  MAX_GROW,
  MIN_GROW,
  type ScreenOutput,
  runInteractive,
  shouldRunInteractive,
} from "./interactive";
import { MAX_SLICES, type Slice, groupSlices, renderChart } from "./pie";
import { NodeModulesNotFoundError, hasPackageJson, scanProject } from "./scan";

const DEFAULT_SLICES = 8;
const DEFAULT_RADIUS = 8;
const DEFAULT_HOLE = 0;
/** The donut must keep a ring at least this many rows thick. */
const MIN_RING = 2;

const HELP = `${pkg.name} ${pkg.version}
${pkg.description}

Usage:
  deps-piechart [directory] [options]

Arguments:
  directory          Project folder that contains node_modules (default: current folder)

Options:
  -n, --slices <n>   Most slices to show, including "other" (2-${MAX_SLICES}, default: ${DEFAULT_SLICES})
  -r, --radius <n>   Pie radius in rows (3-20, default: ${DEFAULT_RADIUS})
  -o, --hole <n>     Donut hole radius in rows, 0 for a solid pie
                     (0 to radius - ${MIN_RING}, default: ${DEFAULT_HOLE})
  -g, --grow <n>     How many rows the selected slice grows outward in interactive mode
                     (${MIN_GROW}-${MAX_GROW}, default: ${DEFAULT_GROW})
  -p, --prod         Count only dependencies, not devDependencies: what your project
                     needs to run
  -f, --flat         Show every folder in node_modules as its own slice, instead of
                     each dependency with what it needs (the default without a package.json)
  -s, --static       Print the chart and exit (also: --no-interactive)
      --json         Print sizes as JSON instead of a chart
      --color        Force colors on
      --no-color     Turn colors off (NO_COLOR is also respected)
  -h, --help         Show this help
  -v, --version      Show the version

Interactive mode (the default in a terminal):
  Up/Down or k/j select a package, Home/End jump to the first/last.
  Enter (or Right) opens a dependency, "shared" or "other" as a pie of its own;
  Left, Backspace or Esc go back.
  q quits, as does Esc at the top level.
  It turns itself off when output is piped, in CI, or with --json.
`;

/** Where the command reads and writes; `process` fits it. */
export interface Io {
  stdin: KeyInput;
  stdout: ScreenOutput & { isTTY?: boolean };
  stderr: { write: (text: string) => unknown };
  env: Readonly<Record<string, string | undefined>>;
}

/** A mistake in how the command was called. Reported with a pointer to --help and exit code 2. */
class UsageError extends Error {}

/**
 * Reads a whole-number option, falling back to a default when it was not given.
 * @param raw - The option's value as typed, or undefined when it was left out.
 * @param name - The option's long name, used in the error message.
 * @param min - The smallest allowed value.
 * @param max - The largest allowed value.
 * @param fallback - The value to use when the option was left out.
 * @throws {UsageError} When the value is not a whole number from `min` to `max`.
 */
const parseIntOption = (
  raw: string | undefined,
  name: string,
  min: number,
  max: number,
  fallback: number,
): number => {
  if (raw === undefined) {
    return fallback;
  }

  const value = Number(raw);

  if (!Number.isInteger(value) || value < min || value > max) {
    throw new UsageError(`--${name} must be a whole number from ${min} to ${max}, got "${raw}"`);
  }

  return value;
};

/**
 * Runs the command: reads the options, scans node_modules and prints the result,
 * either as an interactive chart, a static chart or JSON.
 * @param argv - The command-line arguments, without the `node` and script paths.
 * @param io - Where to read keys and write output, and the environment variables.
 * @returns The exit code: 0 on success.
 */
export const run = async (argv: ReadonlyArray<string>, io: Io): Promise<number> => {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    allowNegative: true,
    options: {
      slices: { type: "string", short: "n" },
      radius: { type: "string", short: "r" },
      hole: { type: "string", short: "o" },
      grow: { type: "string", short: "g" },
      prod: { type: "boolean", short: "p" },
      flat: { type: "boolean", short: "f" },
      static: { type: "boolean", short: "s" },
      interactive: { type: "boolean" },
      json: { type: "boolean" },
      color: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.help === true) {
    io.stdout.write(HELP);

    return 0;
  }

  if (values.version === true) {
    io.stdout.write(`${pkg.version}\n`);

    return 0;
  }

  if (positionals.length > 1) {
    throw new UsageError(`Expected at most one directory, got ${positionals.length}`);
  }

  const sliceCount = parseIntOption(values.slices, "slices", 2, MAX_SLICES, DEFAULT_SLICES);
  const radius = parseIntOption(values.radius, "radius", 3, 20, DEFAULT_RADIUS);
  const hole = parseIntOption(values.hole, "hole", 0, radius - MIN_RING, DEFAULT_HOLE);
  const grow = parseIntOption(values.grow, "grow", MIN_GROW, MAX_GROW, DEFAULT_GROW);
  const projectDir = path.resolve(positionals[0] ?? ".");
  const prod = values.prod === true;

  if (prod && values.flat === true) {
    throw new UsageError("--prod and --flat can't be used together");
  }

  const hasManifest = await hasPackageJson(projectDir);

  if (prod && !hasManifest) {
    throw new UsageError(`--prod needs a package.json, and ${projectDir} has none`);
  }

  const flat = values.flat === true || !hasManifest;
  const totals = flat ? undefined : await scanDependencyTotals(projectDir, prod);
  const packages = totals?.packages ?? (await scanProject(projectDir));
  const sharedSize = (totals?.shared ?? []).reduce((sum, item) => sum + item.size, 0);
  const total = packages.reduce((sum, item) => sum + item.size, sharedSize);

  if (values.json === true) {
    const result =
      totals === undefined
        ? { directory: projectDir, total, packages }
        : { directory: projectDir, total, packages, shared: totals.shared };

    io.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

    return 0;
  }

  const noun = flat ? "package" : prod ? "production dependency" : "dependency";
  const nouns = flat ? "packages" : prod ? "production dependencies" : "dependencies";
  const location = path.join(projectDir, "node_modules");

  if (total === 0) {
    io.stdout.write(`No ${nouns} with any files found in ${location}\n`);

    return 0;
  }

  const color = shouldUseColor(values.color, io.env, io.stdout.isTTY === true);
  const items: Array<Slice> =
    totals === undefined
      ? packages.map((item) => ({ label: item.name, size: item.size }))
      : totalsToSlices(totals);

  const slices = groupSlices(items, sliceCount, { radius, color });
  const fallback = hasManifest ? "" : " (no package.json, so every folder is shown)";
  const header = `${countOf(packages.length, noun, nouns)}, ${formatBytes(total)} in ${location}${fallback}`;
  const interactive = shouldRunInteractive(
    values,
    io.env,
    io.stdin.isTTY === true,
    io.stdout.isTTY === true,
  );

  if (interactive) {
    await runInteractive({
      slices,
      maxSlices: sliceCount,
      radius,
      hole,
      grow,
      color,
      header,
      input: io.stdin,
      output: io.stdout,
    });

    return 0;
  }

  const chart = renderChart(slices, {
    radius,
    hole,
    color,
    width: io.stdout.columns ?? 80,
  });

  io.stdout.write(`${header}\n\n${chart.join("\n")}\n`);

  return 0;
};

/**
 * Runs the command and turns any error into a message and an exit code.
 * @param argv - The command-line arguments, without the `node` and script paths.
 * @param io - Where to read keys and write output, and the environment variables.
 * @returns The exit code: 0 on success, 1 when something went wrong, 2 for a usage mistake.
 */
export const main = async (argv: ReadonlyArray<string>, io: Io): Promise<number> => {
  try {
    return await run(argv, io);
  } catch (error) {
    const isArgError =
      error instanceof UsageError ||
      (error instanceof TypeError &&
        (error as NodeJS.ErrnoException).code?.startsWith("ERR_PARSE_ARGS") === true);

    if (isArgError) {
      io.stderr.write(`deps-piechart: ${error.message}\nRun "deps-piechart --help" for usage.\n`);

      return 2;
    }

    if (error instanceof NodeModulesNotFoundError) {
      io.stderr.write(`deps-piechart: ${error.message}\n`);

      return 1;
    }

    io.stderr.write(`${inspect(error)}\n`);

    return 1;
  }
};
