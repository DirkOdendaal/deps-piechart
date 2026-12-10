#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";

import pkg from "../package.json" with { type: "json" };
import { scanDependencyTotals } from "./deps";
import { formatBytes, shouldUseColor } from "./format";
import {
  DEFAULT_GROW,
  MAX_GROW,
  MIN_GROW,
  runInteractive,
  shouldRunInteractive,
} from "./interactive";
import { MAX_SLICES, type Slice, groupSlices, renderChart } from "./pie";
import { NodeModulesNotFoundError, scanProject } from "./scan";

const DEFAULT_SLICES = 8;
const DEFAULT_RADIUS = 8;
const DEFAULT_HOLE = 0;
/** The donut must keep a ring at least this many rows thick. */
const MIN_RING = 2;

const HELP = `${pkg.name} ${pkg.version}
${pkg.description}

Usage:
  pkg-pie [directory] [options]

Arguments:
  directory          Project folder that contains node_modules (default: current folder)

Options:
  -n, --slices <n>   Number of slices, including "other" (2-${MAX_SLICES}, default: ${DEFAULT_SLICES})
  -r, --radius <n>   Pie radius in rows (3-20, default: ${DEFAULT_RADIUS})
  -o, --hole <n>     Donut hole radius in rows, 0 for a solid pie
                     (0 to radius - ${MIN_RING}, default: ${DEFAULT_HOLE})
  -g, --grow <n>     How many rows the selected slice grows outward in interactive mode
                     (${MIN_GROW}-${MAX_GROW}, default: ${DEFAULT_GROW})
  -d, --direct       Show only the packages listed in package.json, each with everything
                     only it needs; what several of them need is shown as "shared"
  -s, --static       Print the chart and exit (also: --no-interactive)
      --json         Print sizes as JSON instead of a chart
      --color        Force colors on
      --no-color     Turn colors off (NO_COLOR is also respected)
  -h, --help         Show this help
  -v, --version      Show the version

Interactive mode (the default in a terminal):
  Up/Down or k/j select a package, Home/End jump to the first/last.
  Enter (or Right) opens "other" as a pie of its own; Left, Backspace or Esc go back.
  q quits, as does Esc at the top level.
  It turns itself off when output is piped, in CI, or with --json.
`;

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
 * @returns The exit code: 0 on success.
 */
const run = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    allowNegative: true,
    options: {
      slices: { type: "string", short: "n" },
      radius: { type: "string", short: "r" },
      hole: { type: "string", short: "o" },
      grow: { type: "string", short: "g" },
      direct: { type: "boolean", short: "d" },
      static: { type: "boolean", short: "s" },
      interactive: { type: "boolean" },
      json: { type: "boolean" },
      color: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.help === true) {
    process.stdout.write(HELP);

    return 0;
  }

  if (values.version === true) {
    console.log(pkg.version);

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
  const direct = values.direct === true;
  const totals = direct ? await scanDependencyTotals(projectDir) : undefined;
  const packages = totals?.packages ?? (await scanProject(projectDir));
  const sharedSize = (totals?.shared ?? []).reduce((sum, item) => sum + item.size, 0);
  const total = packages.reduce((sum, item) => sum + item.size, sharedSize);

  if (values.json === true) {
    const result =
      totals === undefined
        ? { directory: projectDir, total, packages }
        : { directory: projectDir, total, packages, shared: totals.shared };

    console.log(JSON.stringify(result, null, 2));

    return 0;
  }

  const scope = direct ? "direct dependencies" : "packages";
  const location = path.join(projectDir, "node_modules");

  if (total === 0) {
    console.log(`No ${scope} with any files found in ${location}`);

    return 0;
  }

  const color = shouldUseColor(values.color, process.env, process.stdout.isTTY === true);
  const items: Array<Slice> = packages.map((item) => ({
    label: item.name,
    size: item.size,
  }));

  if (totals !== undefined && sharedSize > 0) {
    items.push({
      label: `shared (${totals.shared.length} packages)`,
      size: sharedSize,
    });
  }

  const slices = groupSlices(items, sliceCount);
  const header = `${packages.length} ${scope}, ${formatBytes(total)} in ${location}`;
  const interactive = shouldRunInteractive(
    values,
    process.env,
    process.stdin.isTTY === true,
    process.stdout.isTTY === true,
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
      input: process.stdin,
      output: process.stdout,
    });

    return 0;
  }

  const chart = renderChart(slices, {
    radius,
    hole,
    color,
    width: process.stdout.columns ?? 80,
  });

  console.log(`${header}\n`);
  console.log(chart.join("\n"));

  return 0;
};

run(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const isArgError =
      error instanceof UsageError ||
      (error instanceof TypeError &&
        (error as NodeJS.ErrnoException).code?.startsWith("ERR_PARSE_ARGS") === true);

    if (isArgError) {
      console.error(`pkg-pie: ${error.message}\nRun "pkg-pie --help" for usage.`);
      process.exitCode = 2;
    } else if (error instanceof NodeModulesNotFoundError) {
      console.error(`pkg-pie: ${error.message}`);
      process.exitCode = 1;
    } else {
      console.error(error);
      process.exitCode = 1;
    }
  },
);
