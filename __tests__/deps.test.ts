import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { packageSlices, resolvePackage, scanDependencyTotals, totalsToSlices } from "../src/deps";
import { NodeModulesNotFoundError } from "../src/scan";

let project: string;

/** Own sizes of the packages made by `pkg`, by folder relative to the project. */
const sizes = new Map<string, number>();

/**
 * Creates a package: a package.json naming its dependencies, and an index.js of `bytes` bytes.
 * @param relativeDir - The package folder, relative to the project.
 * @param bytes - The size of index.js.
 * @param dependencies - The names of the packages it depends on.
 * @param version - The version in package.json; left out when not given.
 * @returns The package's own size: index.js plus package.json.
 */
const pkg = async (
  relativeDir: string,
  bytes: number,
  dependencies: Array<string> = [],
  version?: string,
): Promise<number> => {
  const dir = path.join(project, relativeDir);
  const name = relativeDir.split("node_modules/").at(-1) ?? relativeDir;
  const manifest = JSON.stringify({
    name,
    version,
    dependencies: Object.fromEntries(dependencies.map((dep) => [dep, "1.0.0"])),
  });

  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "package.json"), manifest);
  await writeFile(path.join(dir, "index.js"), "x".repeat(bytes));

  const size = bytes + Buffer.byteLength(manifest);

  sizes.set(relativeDir, size);

  return size;
};

/** Writes the project's own package.json with the given direct dependencies. */
const writeManifest = async (dependencies: Array<string>): Promise<void> => {
  await writeFile(
    path.join(project, "package.json"),
    JSON.stringify({ dependencies: Object.fromEntries(dependencies.map((dep) => [dep, "1.0.0"])) }),
  );
};

/** The own size of a package made by `pkg`. */
const size = (relativeDir: string): number => sizes.get(relativeDir) ?? Number.NaN;

beforeEach(async () => {
  // The real path, since resolvePackage returns real paths (tmpdir can be a short 8.3 path).
  project = await realpath(await mkdtemp(path.join(tmpdir(), "deps-piechart-deps-")));
  sizes.clear();
});

afterEach(async () => {
  await rm(project, { recursive: true, force: true });
});

describe("resolvePackage", () => {
  it("prefers a nested copy, then looks in the folders above", async () => {
    await pkg("node_modules/a", 1);
    await pkg("node_modules/a/node_modules/b", 1);
    await pkg("node_modules/b", 1);
    await pkg("node_modules/c", 1);

    const a = path.join(project, "node_modules/a");

    expect(await resolvePackage(a, "b")).toBe(path.join(a, "node_modules/b"));
    expect(await resolvePackage(a, "c")).toBe(path.join(project, "node_modules/c"));
    expect(await resolvePackage(a, "missing")).toBeUndefined();
  });
});

describe("scanDependencyTotals", () => {
  it("adds the packages only one dependency needs to that dependency", async () => {
    await writeManifest(["a", "b"]);
    await pkg("node_modules/a", 100, ["a-dep"]);
    await pkg("node_modules/a-dep", 50, ["a-dep-dep"]);
    await pkg("node_modules/a-dep-dep", 20);
    await pkg("node_modules/b", 10);

    const result = await scanDependencyTotals(project);

    expect(result.shared).toEqual([]);
    expect(result.packages).toEqual([
      {
        name: "a",
        size: size("node_modules/a") + size("node_modules/a-dep") + size("node_modules/a-dep-dep"),
        dependencies: [
          { name: "a-dep", size: size("node_modules/a-dep") },
          { name: "a-dep-dep", size: size("node_modules/a-dep-dep") },
        ],
      },
      { name: "b", size: size("node_modules/b"), dependencies: [] },
    ]);
  });

  it("lists packages that several dependencies need as shared", async () => {
    await writeManifest(["a", "b"]);
    await pkg("node_modules/a", 10, ["common"]);
    await pkg("node_modules/b", 10, ["common"]);
    await pkg("node_modules/common", 500, ["common-dep"]);
    await pkg("node_modules/common-dep", 5);

    const result = await scanDependencyTotals(project);

    expect(result.packages.map((p) => [p.name, p.size])).toEqual([
      ["a", size("node_modules/a")],
      ["b", size("node_modules/b")],
    ]);
    expect(result.shared).toEqual([
      { name: "common", size: size("node_modules/common"), usedBy: ["a", "b"] },
      { name: "common-dep", size: size("node_modules/common-dep"), usedBy: ["a", "b"] },
    ]);
  });

  it("counts what a direct dependency needs toward it, even when another one uses it", async () => {
    await writeManifest(["app", "lib"]);
    await pkg("node_modules/app", 10, ["lib"]);
    await pkg("node_modules/lib", 10, ["lib-dep"]);
    await pkg("node_modules/lib-dep", 30);

    const result = await scanDependencyTotals(project);

    expect(result.shared).toEqual([]);
    expect(result.packages.find((p) => p.name === "lib")?.size).toBe(
      size("node_modules/lib") + size("node_modules/lib-dep"),
    );
    expect(result.packages.find((p) => p.name === "app")?.size).toBe(size("node_modules/app"));
  });

  it("counts each copy of a nested package once, toward the package that has it", async () => {
    await writeManifest(["a", "b"]);
    await pkg("node_modules/a", 10, ["x"]);
    await pkg("node_modules/a/node_modules/x", 200);
    await pkg("node_modules/b", 10, ["x"]);
    await pkg("node_modules/x", 100);

    const result = await scanDependencyTotals(project);

    expect(result.shared).toEqual([]);
    expect(result.packages).toEqual([
      {
        name: "a",
        size: size("node_modules/a") + size("node_modules/a/node_modules/x"),
        dependencies: [{ name: "x", size: size("node_modules/a/node_modules/x") }],
      },
      {
        name: "b",
        size: size("node_modules/b") + size("node_modules/x"),
        dependencies: [{ name: "x", size: size("node_modules/x") }],
      },
    ]);
  });

  it("splits a copy's hard-linked files between the copies, as pnpm links them", async () => {
    await writeManifest(["a", "b"]);
    await pkg("node_modules/a", 10, ["x"]);
    await pkg("node_modules/b", 10, ["x"]);
    await pkg("node_modules/a/node_modules/x", 201);
    await mkdir(path.join(project, "node_modules/b/node_modules/x"), { recursive: true });
    for (const name of ["package.json", "index.js"]) {
      await link(
        path.join(project, "node_modules/a/node_modules/x", name),
        path.join(project, "node_modules/b/node_modules/x", name),
      );
    }

    const xSize = size("node_modules/a/node_modules/x");
    const result = await scanDependencyTotals(project);

    expect(result.packages.map((item) => item.dependencies)).toEqual([
      // Split evenly, with the odd byte going to the copy found first.
      [{ name: "x", size: Math.ceil(xSize / 2) }],
      [{ name: "x", size: Math.floor(xSize / 2) }],
    ]);
    expect(result.packages.reduce((sum, item) => sum + item.size, 0)).toBe(
      size("node_modules/a") + size("node_modules/b") + xSize,
    );
  });

  it("handles dependency cycles and skips packages that are not installed", async () => {
    await writeManifest(["a", "not-installed"]);
    await pkg("node_modules/a", 10, ["b", "missing"]);
    await pkg("node_modules/b", 10, ["a"]);

    const result = await scanDependencyTotals(project);

    expect(result.packages).toEqual([
      {
        name: "a",
        size: size("node_modules/a") + size("node_modules/b"),
        dependencies: [{ name: "b", size: size("node_modules/b") }],
      },
    ]);
  });

  it("follows pnpm's linked layout", async () => {
    await writeManifest(["a"]);
    await pkg("node_modules/.pnpm/a@1.0.0/node_modules/a", 10, ["b"]);
    await pkg("node_modules/.pnpm/b@1.0.0/node_modules/b", 40);
    await symlink(
      path.join(project, "node_modules/.pnpm/b@1.0.0/node_modules/b"),
      path.join(project, "node_modules/.pnpm/a@1.0.0/node_modules/b"),
      "junction",
    );
    await symlink(
      path.join(project, "node_modules/.pnpm/a@1.0.0/node_modules/a"),
      path.join(project, "node_modules/a"),
      "junction",
    );

    const [a] = (await scanDependencyTotals(project)).packages;

    expect(a?.size).toBe(
      size("node_modules/.pnpm/a@1.0.0/node_modules/a") +
        size("node_modules/.pnpm/b@1.0.0/node_modules/b"),
    );
  });

  it("leaves out devDependencies and what only they need with prod", async () => {
    await writeFile(
      path.join(project, "package.json"),
      JSON.stringify({ dependencies: { app: "1.0.0" }, devDependencies: { tool: "1.0.0" } }),
    );
    await pkg("node_modules/app", 10, ["common"]);
    await pkg("node_modules/tool", 10, ["common", "tool-dep"]);
    await pkg("node_modules/common", 20);
    await pkg("node_modules/tool-dep", 30);

    const all = await scanDependencyTotals(project);
    const prod = await scanDependencyTotals(project, true);

    expect(all.shared.map((item) => item.name)).toEqual(["common"]);
    expect(prod.shared).toEqual([]);
    expect(prod.packages).toEqual([
      {
        name: "app",
        size: size("node_modules/app") + size("node_modules/common"),
        dependencies: [{ name: "common", size: size("node_modules/common") }],
      },
    ]);
  });

  it("fails with a clear error when there is no node_modules", async () => {
    await writeManifest([]);

    await expect(scanDependencyTotals(project)).rejects.toBeInstanceOf(NodeModulesNotFoundError);
  });
});

describe("totalsToSlices", () => {
  it("gives dependency slices their parts and adds a shared slice", () => {
    const slices = totalsToSlices({
      packages: [
        { name: "a", size: 30, dependencies: [{ name: "a-dep", size: 10 }] },
        { name: "b", size: 5, dependencies: [] },
      ],
      shared: [{ name: "common", size: 8, usedBy: ["a", "b"] }],
    });

    expect(slices).toEqual([
      {
        label: "a",
        size: 30,
        children: [
          { label: "a (own files)", size: 20 },
          { label: "a-dep", size: 10 },
        ],
        title: "a: own files and dependencies used only by it",
      },
      { label: "b", size: 5 },
      {
        label: "shared (1 package)",
        size: 8,
        title: "shared: what more than one of your dependencies needs",
        children: [{ label: "common", size: 8, note: "used by a, b" }],
      },
    ]);
  });

  it("leaves out the shared slice when nothing is shared", () => {
    expect(totalsToSlices({ packages: [], shared: [] })).toEqual([]);
  });
});

describe("versions", () => {
  it("reports each package's version, and none when package.json has none", async () => {
    await writeManifest(["a", "b"]);
    await pkg("node_modules/a", 10, ["a-dep"], "1.2.3");
    await pkg("node_modules/a-dep", 10, [], "0.1.0");
    await pkg("node_modules/b", 10);

    const result = await scanDependencyTotals(project);

    expect(result.packages.map((item) => [item.name, item.version])).toEqual([
      ["a", "1.2.3"],
      ["b", undefined],
    ]);
    expect(result.packages[0]?.dependencies).toEqual([
      { name: "a-dep", version: "0.1.0", size: size("node_modules/a-dep") },
    ]);
    expect(JSON.parse(JSON.stringify(result.packages[1]))).toEqual({
      name: "b",
      size: size("node_modules/b"),
      dependencies: [],
    });
  });

  it("adds the version to a shared package installed in two versions", async () => {
    await writeManifest(["a", "b", "c", "d"]);
    await pkg("node_modules/a", 10, ["x"]);
    await pkg("node_modules/b", 10, ["x"]);
    await pkg("node_modules/x", 100, [], "1.0.0");
    await pkg("node_modules/c", 10, ["y"]);
    await pkg("node_modules/d", 10, ["y"]);
    await pkg("node_modules/y", 300, ["x"], "3.0.0");
    await pkg("node_modules/y/node_modules/x", 200, [], "2.0.0");

    const shared = totalsToSlices(await scanDependencyTotals(project)).at(-1)?.children;

    expect(shared?.map((child) => [child.label, child.note])).toEqual([
      ["y", "used by c, d"],
      ["x@2.0.0", "used by c, d"],
      ["x@1.0.0", "used by a, b"],
    ]);
  });

  it("adds the version to a package one dependency needs in two versions", async () => {
    await writeManifest(["a"]);
    await pkg("node_modules/a", 10, ["p", "q"]);
    await pkg("node_modules/p", 10, ["x"]);
    await pkg("node_modules/x", 100, [], "1.0.0");
    await pkg("node_modules/q", 10, ["x"]);
    await pkg("node_modules/q/node_modules/x", 200, [], "2.0.0");

    const [slice] = totalsToSlices(await scanDependencyTotals(project));

    expect(slice?.children?.map((child) => child.label)).toEqual([
      "a (own files)",
      "x@2.0.0",
      "x@1.0.0",
      "p",
      "q",
    ]);
  });

  it("merges copies of the same version into one slice", async () => {
    await writeManifest(["a"]);
    await pkg("node_modules/a", 10, ["p", "q"]);
    await pkg("node_modules/p", 10, ["x"]);
    await pkg("node_modules/p/node_modules/x", 100, [], "2.0.0");
    await pkg("node_modules/q", 10, ["x"]);
    await pkg("node_modules/q/node_modules/x", 100, [], "2.0.0");

    const result = await scanDependencyTotals(project);
    const [slice] = totalsToSlices(result);

    // The JSON keeps one entry per copy; the chart merges them.
    expect(result.packages[0]?.dependencies.map((dep) => dep.name)).toEqual(["x", "x", "p", "q"]);
    expect(slice?.children?.slice(1).map((child) => [child.label, child.size])).toEqual([
      ["x (2 copies)", size("node_modules/p/node_modules/x") * 2],
      ["p", size("node_modules/p")],
      ["q", size("node_modules/q")],
    ]);
  });

  it("names everyone who uses any copy of a shared package", () => {
    expect(
      packageSlices([
        { name: "x", version: "1.0.0", size: 5, usedBy: ["a", "b"] },
        { name: "x", version: "1.0.0", size: 5, usedBy: ["c", "b"] },
        { name: "y", size: 7, usedBy: ["a", "c"] },
      ]),
    ).toEqual([
      { label: "x (2 copies)", size: 10, note: "used by a, b, c" },
      { label: "y", size: 7, note: "used by a, c" },
    ]);
  });

  it("leaves the version out of a name when a copy has none", () => {
    expect(
      packageSlices([
        { name: "x", size: 3 },
        { name: "x", version: "1.0.0", size: 2 },
        { name: "y", version: "1.0.0", size: 1 },
      ]),
    ).toEqual([
      { label: "x", size: 3 },
      { label: "x@1.0.0", size: 2 },
      { label: "y", size: 1 },
    ]);
  });
});

describe("scanDependencyTotals with unusual packages", () => {
  it("uses the folder name when package.json is broken or has no name", async () => {
    await writeManifest(["broken", "unnamed"]);
    await mkdir(path.join(project, "node_modules/broken"), { recursive: true });
    await writeFile(path.join(project, "node_modules/broken/package.json"), "{ not json");
    await mkdir(path.join(project, "node_modules/unnamed"), { recursive: true });
    await writeFile(
      path.join(project, "node_modules/unnamed/package.json"),
      JSON.stringify({ dependencies: { dep: "1" } }),
    );
    await pkg("node_modules/dep", 5);

    const names = (await scanDependencyTotals(project)).packages.map((item) => [
      item.name,
      item.dependencies.map((dep) => dep.name),
    ]);

    expect(names).toEqual([
      ["unnamed", ["dep"]],
      ["broken", []],
    ]);
  });

  it("skips a dependency that is a file, not a folder", async () => {
    await mkdir(path.join(project, "node_modules"), { recursive: true });
    await writeFile(path.join(project, "node_modules/not-a-folder"), "");

    expect(await resolvePackage(project, "not-a-folder")).toBeUndefined();
  });

  it("looks further up when a package's node_modules is a file", async () => {
    await pkg("node_modules/a", 1);
    await writeFile(path.join(project, "node_modules/a/node_modules"), "");
    await pkg("node_modules/b", 1);

    expect(await resolvePackage(path.join(project, "node_modules/a"), "b")).toBe(
      path.join(project, "node_modules/b"),
    );
  });
});
