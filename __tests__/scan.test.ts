import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  NodeModulesNotFoundError,
  folderSize,
  hasPackageJson,
  readDirectDependencies,
  scanProject,
} from "../src/scan";

let project: string;

/** Creates a file of exactly `bytes` bytes, making its folders as needed. */
const file = async (relativePath: string, bytes: number): Promise<void> => {
  const fullPath = path.join(project, relativePath);

  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, "x".repeat(bytes));
};

beforeEach(async () => {
  project = await mkdtemp(path.join(tmpdir(), "deps-piechart-"));
});

afterEach(async () => {
  await rm(project, { recursive: true, force: true });
});

describe("folderSize", () => {
  it("adds up files in nested folders", async () => {
    await file("dir/a.txt", 10);
    await file("dir/sub/b.txt", 5);

    expect(await folderSize(path.join(project, "dir"))).toBe(15);
  });

  it("leaves out the folder named to skip", async () => {
    await file("dir/a.txt", 10);
    await file("dir/node_modules/b/index.js", 1000);

    expect(await folderSize(path.join(project, "dir"), "node_modules")).toBe(10);
  });

  it("counts a file linked twice into the folder once", async () => {
    await file("dir/a.txt", 10);
    await link(path.join(project, "dir/a.txt"), path.join(project, "dir/b.txt"));

    expect(await folderSize(path.join(project, "dir"))).toBe(10);
  });

  it("returns 0 for a folder that does not exist", async () => {
    expect(await folderSize(path.join(project, "missing"))).toBe(0);
  });
});

describe("scanProject", () => {
  it("measures each package, largest first, with nested node_modules included", async () => {
    await file("node_modules/small/index.js", 10);
    await file("node_modules/big/index.js", 100);
    await file("node_modules/big/node_modules/nested/index.js", 25);

    expect(await scanProject(project)).toEqual([
      { name: "big", size: 125 },
      { name: "small", size: 10 },
    ]);
  });

  it("splits a file hard-linked into several packages evenly between them", async () => {
    await file("node_modules/a/index.js", 10);
    await file("node_modules/a/shared.js", 101);
    await file("node_modules/b/index.js", 20);
    await link(
      path.join(project, "node_modules/a/shared.js"),
      path.join(project, "node_modules/b/shared.js"),
    );

    const result = await scanProject(project);
    const sizeOf = (name: string): number => result.find((item) => item.name === name)?.size ?? 0;

    // 101 bytes split evenly, the odd byte going to whichever package is listed first.
    expect([sizeOf("a") - 10, sizeOf("b") - 20].sort()).toEqual([50, 51]);
  });

  it("names scoped packages with their scope", async () => {
    await file("node_modules/@scope/one/index.js", 30);
    await file("node_modules/@scope/two/index.js", 20);

    expect(await scanProject(project)).toEqual([
      { name: "@scope/one", size: 30 },
      { name: "@scope/two", size: 20 },
    ]);
  });

  it("skips tool folders and files such as .bin and .package-lock.json", async () => {
    await file("node_modules/real/index.js", 10);
    await file("node_modules/.bin/real", 999);
    await file("node_modules/.package-lock.json", 999);
    await file("node_modules/.cache/thing", 999);

    expect(await scanProject(project)).toEqual([{ name: "real", size: 10 }]);
  });

  it("follows linked packages (pnpm, workspaces, npm link)", async () => {
    await file("packages/linked/index.js", 40);
    await mkdir(path.join(project, "node_modules"), { recursive: true });
    // A junction works on Windows without admin rights; other platforms ignore the type.
    await symlink(
      path.join(project, "packages/linked"),
      path.join(project, "node_modules/linked"),
      "junction",
    );

    expect(await scanProject(project)).toEqual([{ name: "linked", size: 40 }]);
  });

  it("fails with a clear error when there is no node_modules", async () => {
    await expect(scanProject(project)).rejects.toBeInstanceOf(NodeModulesNotFoundError);
  });
});

describe("readDirectDependencies", () => {
  it("reads dependencies, devDependencies and optionalDependencies", async () => {
    await writeFile(
      path.join(project, "package.json"),
      JSON.stringify({
        dependencies: { dep: "1.0.0" },
        devDependencies: { "@scope/dev": "1.0.0" },
        optionalDependencies: { optional: "1.0.0" },
        peerDependencies: { peer: "1.0.0" },
      }),
    );

    expect([...(await readDirectDependencies(project))].sort()).toEqual([
      "@scope/dev",
      "dep",
      "optional",
    ]);
  });
});

describe("readDirectDependencies with prod", () => {
  it("leaves out devDependencies", async () => {
    await writeFile(
      path.join(project, "package.json"),
      JSON.stringify({
        dependencies: { dep: "1.0.0" },
        devDependencies: { dev: "1.0.0" },
        optionalDependencies: { optional: "1.0.0" },
      }),
    );

    expect([...(await readDirectDependencies(project, true))].sort()).toEqual(["dep", "optional"]);
  });
});

describe("hasPackageJson", () => {
  it("tells whether the folder has a package.json", async () => {
    expect(await hasPackageJson(project)).toBe(false);

    await writeFile(path.join(project, "package.json"), "{}");

    expect(await hasPackageJson(project)).toBe(true);
  });
});

describe("scanProject with unusual node_modules contents", () => {
  it("skips plain files, including inside a scope folder", async () => {
    await file("node_modules/pkg/index.js", 10);
    await file("node_modules/README.md", 500);
    await file("node_modules/@scope/notes.txt", 500);

    expect(await scanProject(project)).toEqual([{ name: "pkg", size: 10 }]);
  });

  it("skips broken links and does not follow links inside a package", async () => {
    await file("node_modules/pkg/index.js", 10);
    await file("elsewhere/big.js", 1000);
    await file("gone/index.js", 1);
    // A link inside a package points at files counted where they live, so it adds nothing.
    await symlink(
      path.join(project, "elsewhere"),
      path.join(project, "node_modules/pkg/linked"),
      "junction",
    );
    await symlink(
      path.join(project, "gone"),
      path.join(project, "node_modules/broken"),
      "junction",
    );
    await rm(path.join(project, "gone"), { recursive: true });

    expect(await scanProject(project)).toEqual([{ name: "pkg", size: 10 }]);
  });

  it("sorts packages of the same size by name", async () => {
    await file("node_modules/b/index.js", 10);
    await file("node_modules/a/index.js", 10);

    expect((await scanProject(project)).map((pkg) => pkg.name)).toEqual(["a", "b"]);
  });

  it("fails with a clear error when node_modules is a file", async () => {
    await file("node_modules", 1);

    await expect(scanProject(project)).rejects.toBeInstanceOf(NodeModulesNotFoundError);
  });
});
