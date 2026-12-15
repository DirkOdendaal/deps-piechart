import type { BigIntStats, Stats } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolvePackage } from "../src/deps";
import { findNodeModules, folderSize, hasPackageJson, listPackages } from "../src/scan";

// The real file system, except that each test can make one call fail or answer differently.
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();

  return {
    ...real,
    readdir: vi.fn(real.readdir),
    lstat: vi.fn(real.lstat),
    stat: vi.fn(real.stat),
    realpath: vi.fn(real.realpath),
  };
});

let project: string;

/** A file system error with the given code, such as "EACCES". */
const failure = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: simulated`), { code });

beforeEach(async () => {
  project = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "deps-piechart-fs-")));
  await fs.mkdir(path.join(project, "node_modules/pkg"), { recursive: true });
  await fs.writeFile(path.join(project, "node_modules/pkg/index.js"), "x".repeat(10));
});

afterEach(async () => {
  vi.mocked(fs.readdir).mockReset();
  vi.mocked(fs.lstat).mockReset();
  vi.mocked(fs.stat).mockReset();
  vi.mocked(fs.realpath).mockReset();
  vi.restoreAllMocks();
  await fs.rm(project, { recursive: true, force: true });
});

describe("file system errors", () => {
  it("treats a folder it may not read as empty, but passes other errors on", async () => {
    const dir = path.join(project, "node_modules/pkg");

    vi.mocked(fs.readdir).mockRejectedValueOnce(failure("EACCES"));
    expect(await folderSize(dir)).toBe(0);

    vi.mocked(fs.readdir).mockRejectedValueOnce(failure("EIO"));
    await expect(folderSize(dir)).rejects.toThrow("EIO");
  });

  it("counts a file that vanished or is locked as 0, but passes other errors on", async () => {
    const dir = path.join(project, "node_modules/pkg");

    vi.mocked(fs.lstat).mockRejectedValueOnce(failure("ENOENT"));
    expect(await folderSize(dir)).toBe(0);

    vi.mocked(fs.lstat).mockRejectedValueOnce(failure("EPERM"));
    expect(await folderSize(dir)).toBe(0);

    vi.mocked(fs.lstat).mockRejectedValueOnce(failure("EIO"));
    await expect(folderSize(dir)).rejects.toThrow("EIO");
  });

  it("does not merge linked files whose file system reports 0 as every inode", async () => {
    const dir = path.join(project, "node_modules/pkg");
    const noInode = { size: 10n, nlink: 2n, dev: 1n, ino: 0n } as BigIntStats;

    await fs.writeFile(path.join(dir, "other.js"), "x".repeat(10));
    vi.mocked(fs.lstat).mockResolvedValueOnce(noInode).mockResolvedValueOnce(noInode);

    expect(await folderSize(dir)).toBe(20);
  });

  it("skips a linked package that points at a file, and passes link errors on", async () => {
    const nodeModules = path.join(project, "node_modules");

    await fs.symlink(path.join(nodeModules, "pkg"), path.join(nodeModules, "linked"), "junction");

    vi.mocked(fs.stat).mockResolvedValueOnce({ isDirectory: () => false } as Stats);
    expect((await listPackages(nodeModules)).map((item) => item.name)).toEqual(["pkg"]);

    vi.mocked(fs.realpath).mockRejectedValueOnce(failure("EIO"));
    await expect(listPackages(nodeModules)).rejects.toThrow("EIO");
  });

  it("passes on unexpected errors while finding a package", async () => {
    vi.mocked(fs.realpath).mockRejectedValueOnce(failure("EIO"));

    await expect(resolvePackage(project, "pkg")).rejects.toThrow("EIO");
  });

  it("passes on unexpected errors while checking the project folder", async () => {
    vi.mocked(fs.stat).mockRejectedValueOnce(failure("EIO"));
    await expect(hasPackageJson(project)).rejects.toThrow("EIO");

    vi.mocked(fs.stat).mockRejectedValueOnce(failure("EIO"));
    await expect(findNodeModules(project)).rejects.toThrow("EIO");
  });
});
