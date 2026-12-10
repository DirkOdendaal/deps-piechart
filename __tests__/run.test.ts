import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import pkg from "../package.json" with { type: "json" };
import { type Io, main } from "../src/run";
import { FakeInput, FakeOutput } from "./helpers/terminal";

let project: string;

/** A terminal for one run of the command: input, output, errors and environment. */
interface FakeIo extends Io {
  stdin: FakeInput;
  stdout: FakeOutput & { isTTY?: boolean };
  stderr: { text: string; write: (text: string) => boolean };
}

/** Makes a non-interactive terminal, as when the output is piped. */
const fakeIo = (env: Record<string, string> = {}): FakeIo => {
  const stdin = new FakeInput();
  const stdout: FakeOutput & { isTTY?: boolean } = new FakeOutput();
  const stderr = {
    text: "",
    write(text: string): boolean {
      this.text += text;

      return true;
    },
  };

  stdin.isTTY = false;

  return { stdin, stdout, stderr, env };
};

/** Creates a package with a package.json and an index.js of `bytes` bytes. */
const pkgDir = async (name: string, bytes: number, deps: Array<string> = []): Promise<void> => {
  const dir = path.join(project, "node_modules", name);

  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name, dependencies: Object.fromEntries(deps.map((dep) => [dep, "1"])) }),
  );
  await writeFile(path.join(dir, "index.js"), "x".repeat(bytes));
};

/** Writes the project's package.json. */
const manifest = async (fields: Record<string, Record<string, string>>): Promise<void> => {
  await writeFile(path.join(project, "package.json"), JSON.stringify(fields));
};

/** Runs the command in the test project and returns the exit code with what it printed. */
const runIn = async (
  args: Array<string>,
  io: FakeIo = fakeIo(),
): Promise<{ code: number; out: string; err: string }> => {
  const code = await main([project, ...args], io);

  return { code, out: io.stdout.written, err: io.stderr.text };
};

beforeEach(async () => {
  project = await realpath(await mkdtemp(path.join(tmpdir(), "deps-piechart-run-")));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(project, { recursive: true, force: true });
});

describe("main", () => {
  it("prints the help and the version", async () => {
    const io = fakeIo();

    expect(await main(["--help"], io)).toBe(0);
    expect(io.stdout.written).toContain("Usage:");
    expect(io.stdout.written).toContain("--prod");

    const versionIo = fakeIo();

    expect(await main(["-v"], versionIo)).toBe(0);
    expect(versionIo.stdout.written).toBe(`${pkg.version}\n`);
  });

  it("reports usage mistakes with exit code 2 and a pointer to the help", async () => {
    const cases: Array<[Array<string>, string]> = [
      [["a", "b"], "Expected at most one directory, got 2"],
      [["--slices", "1"], '--slices must be a whole number from 2 to 12, got "1"'],
      [["--radius", "x"], '--radius must be a whole number from 3 to 20, got "x"'],
      [["--bogus"], "Unknown option '--bogus'"],
    ];

    for (const [args, message] of cases) {
      const io = fakeIo();

      expect(await main(args, io)).toBe(2);
      expect(io.stderr.text).toContain(`deps-piechart: ${message}`);
      expect(io.stderr.text).toContain('Run "deps-piechart --help" for usage.');
    }
  });

  it("refuses --prod with --flat, and --prod without a package.json", async () => {
    await mkdir(path.join(project, "node_modules"));

    const both = await runIn(["--prod", "--flat"]);

    expect(both.code).toBe(2);
    expect(both.err).toContain("--prod and --flat can't be used together");

    const noManifest = await runIn(["--prod"]);

    expect(noManifest.code).toBe(2);
    expect(noManifest.err).toContain("--prod needs a package.json");
  });

  it("says when there is no node_modules, with exit code 1", async () => {
    const { code, err } = await runIn([]);

    expect(code).toBe(1);
    expect(err).toBe(
      `deps-piechart: No node_modules folder found in ${project}. Run npm install first.\n`,
    );
  });

  it("prints any other error in full, with exit code 1", async () => {
    await mkdir(path.join(project, "node_modules"));
    await writeFile(path.join(project, "package.json"), "{ not json");

    const { code, err } = await runIn([]);

    expect(code).toBe(1);
    expect(err).toContain("SyntaxError");
  });

  it("says when there is nothing to show", async () => {
    await manifest({});
    await mkdir(path.join(project, "node_modules"));

    const { code, out } = await runIn([]);

    expect(code).toBe(0);
    expect(out).toContain("No dependencies with any files found in");
  });

  it("prints each dependency with what it needs, and a shared slice", async () => {
    await manifest({ dependencies: { a: "1", b: "1" } });
    await pkgDir("a", 100, ["common"]);
    await pkgDir("b", 50, ["common"]);
    await pkgDir("common", 30);

    const { code, out } = await runIn(["--static", "--no-color"]);

    expect(code).toBe(0);
    expect(out).toMatch(/^2 dependencies, \d+ B in /);
    expect(out).toContain("## a");
    expect(out).toContain("shared (1 package)");
  });

  it("counts only production dependencies with --prod", async () => {
    await manifest({ dependencies: { a: "1" }, devDependencies: { b: "1" } });
    await pkgDir("a", 100);
    await pkgDir("b", 50);

    const { out } = await runIn(["--prod", "--static"]);

    expect(out).toMatch(/^1 production dependency, /);
    expect(out).not.toContain("b ");
  });

  it("shows every folder with --flat, or when there is no package.json", async () => {
    await pkgDir("a", 100);
    await pkgDir("b", 50);

    const fallback = await runIn(["--static"]);

    expect(fallback.out).toMatch(/^2 packages, .* \(no package\.json, so every folder is shown\)/);

    await manifest({ dependencies: { a: "1" } });

    const flat = await runIn(["--flat", "--static"]);

    expect(flat.out).toMatch(/^2 packages, /);
    expect(flat.out).not.toContain("no package.json");
  });

  it("prints JSON, with shared packages unless --flat", async () => {
    await manifest({ dependencies: { a: "1" } });
    await pkgDir("a", 100);

    const totals = JSON.parse((await runIn(["--json"])).out) as Record<string, unknown>;
    const flat = JSON.parse((await runIn(["--json", "--flat"])).out) as Record<string, unknown>;

    expect(totals).toMatchObject({ directory: project, shared: [] });
    expect(totals["packages"]).toEqual([
      { name: "a", size: expect.any(Number) as number, dependencies: [] },
    ]);
    expect(flat).not.toHaveProperty("shared");
  });

  it("uses colors when asked and fits the chart to the terminal width", async () => {
    await manifest({ dependencies: { a: "1" } });
    await pkgDir("a", 100);

    const io = fakeIo({ FORCE_COLOR: "1" });

    io.stdout.columns = 20;

    const { out } = await runIn(["--static"], io);

    expect(out).toContain("\u001B[38;5;");
    // Too narrow for the pie and the legend side by side, so the legend goes below the pie.
    expect(out.trimEnd().split("\n").at(-1)).toMatch(/a +\d+ B +100\.0%$/);
  });

  it("starts interactive mode in a terminal and ends when q is pressed", async () => {
    await manifest({ dependencies: { a: "1" } });
    await pkgDir("a", 100);

    const io = fakeIo();

    io.stdin.isTTY = true;
    io.stdout.isTTY = true;

    const done = runIn(["--no-color"], io);

    await sleep(100);
    expect(io.stdout.screen()).toContain("q quit");

    io.stdin.press("q");

    expect((await done).code).toBe(0);
  });

  it("takes number options, the current folder by default, and an unknown terminal width", async () => {
    await manifest({ dependencies: { a: "1" } });
    await pkgDir("a", 100);
    vi.spyOn(process, "cwd").mockReturnValue(project);

    const io = fakeIo();

    Object.assign(io.stdout, { columns: undefined });

    const code = await main(
      ["--slices", "5", "--radius", "4", "--hole", "2", "--grow", "2", "--static"],
      io,
    );

    expect(code).toBe(0);
    expect(io.stdout.written).toContain(path.join(project, "node_modules"));
  });
});
