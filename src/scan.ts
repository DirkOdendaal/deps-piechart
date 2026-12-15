import type { Dirent } from "node:fs";
import { lstat, readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";

export interface PackageSize {
  /** Package name, including the scope for scoped packages (e.g. "@types/node"). */
  name: string;
  /** The version from the package's package.json, when it has one. */
  version?: string;
  /** Total size in bytes of every file in the package folder, nested node_modules included. */
  size: number;
}

/** Thrown when the project folder has no node_modules folder to scan. */
export class NodeModulesNotFoundError extends Error {
  constructor(readonly directory: string) {
    super(`No node_modules folder found in ${directory}. Run npm install first.`);
    this.name = "NodeModulesNotFoundError";
  }
}

/**
 * Whether a file system error means the path is gone or not readable. The scan skips those
 * paths, since files can disappear mid-scan and some folders may be locked.
 */
export const isMissingOrDenied = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;

  return code === "ENOENT" || code === "EACCES" || code === "EPERM";
};

/** Lists a folder's entries, or returns an empty list when it is missing or not readable. */
export const readDirSafe = async (dir: string): Promise<Array<Dirent>> => {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isMissingOrDenied(error)) {
      return [];
    }
    throw error;
  }
};

/** A file found while measuring a folder. */
interface FoundFile {
  size: number;
  /**
   * The file's device and inode, set when it has more than one hard link, since only then can it
   * show up in more than one folder.
   */
  id?: string;
}

/**
 * Lists every file under a folder with its size.
 * Symlinks inside the folder are not followed: they point at files that are counted where they live
 * (e.g. node_modules/.bin links), and following them could loop forever.
 * @param dir - The folder to list.
 * @param skip - The name of a folder directly inside `dir` to leave out, such as "node_modules".
 */
const listFiles = async (dir: string, skip?: string): Promise<Array<FoundFile>> => {
  const entries = await readDirSafe(dir);
  const groups = await Promise.all(
    entries.map(async (entry): Promise<Array<FoundFile>> => {
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        return entry.name === skip ? [] : listFiles(fullPath);
      }

      if (entry.isFile()) {
        try {
          // Bigint, since NTFS file ids can be larger than a number holds exactly.
          const stats = await lstat(fullPath, { bigint: true });
          const size = Number(stats.size);

          // Some file systems (FAT, some network shares) report 0 as every file's inode.
          return stats.nlink > 1n && stats.ino !== 0n
            ? [{ size, id: `${stats.dev}:${stats.ino}` }]
            : [{ size }];
        } catch (error) {
          if (isMissingOrDenied(error)) {
            return [];
          }
          throw error;
        }
      }

      return [];
    }),
  );

  return groups.flat();
};

/** A hard-linked file and the folders that hold it, by their place in the list measured. */
interface LinkedFile {
  size: number;
  holders: Array<number>;
}

/**
 * The part of a hard-linked file's size that one folder holding it gets: an even split, with
 * the bytes left over going one each to the first folders.
 */
const shareOf = (file: LinkedFile, holder: number): number => {
  const base = Math.floor(file.size / file.holders.length);

  return base + (file.holders.indexOf(holder) < file.size % file.holders.length ? 1 : 0);
};

/**
 * Adds up the size of every file under each of several folders.
 * A file hard-linked into more than one of them counts once, its size split evenly between the
 * folders that hold it. pnpm links every file from its store, so copies of a package installed
 * for different peer dependencies, and files that versions of a package have in common, are one
 * file on disk. A file linked more than once into one folder counts once.
 * Symlinks inside the folders are not followed.
 * @param folders - The folders to measure.
 * @param skip - The name of a folder directly inside each folder to leave out, such as
 *   "node_modules".
 * @returns Each folder with its size, in the order given.
 */
export const measureFolders = async <T extends { dir: string }>(
  folders: ReadonlyArray<T>,
  skip?: string,
): Promise<Array<T & { size: number }>> => {
  const listed = await Promise.all(
    folders.map(async (folder) => ({ folder, files: await listFiles(folder.dir, skip) })),
  );
  const linked = new Map<string, LinkedFile>();
  const found = listed.map(({ folder, files }, index) => ({
    folder,
    files: files.map((file): number | LinkedFile => {
      if (file.id === undefined) {
        return file.size;
      }

      const known = linked.get(file.id) ?? { size: file.size, holders: [] };

      // Folders are gone through in order, so a folder already holding it is the last one.
      if (known.holders.at(-1) !== index) {
        known.holders.push(index);
      }
      linked.set(file.id, known);

      return known;
    }),
  }));

  return found.map(({ folder, files }, index) => {
    const counted = new Set<LinkedFile>();
    let size = 0;

    for (const file of files) {
      if (typeof file === "number") {
        size += file;
      } else if (!counted.has(file)) {
        counted.add(file);
        size += shareOf(file, index);
      }
    }

    return { ...folder, size };
  });
};

/**
 * Adds up the size of every file under a folder, counting a file linked into it more than once
 * only once. Symlinks inside the folder are not followed.
 * @param dir - The folder to measure.
 * @param skip - The name of a folder directly inside `dir` to leave out, such as "node_modules".
 */
export const folderSize = async (dir: string, skip?: string): Promise<number> =>
  (await measureFolders([{ dir }], skip)).reduce((sum, folder) => sum + folder.size, 0);

interface PackageFolder {
  name: string;
  dir: string;
}

/**
 * Resolves a node_modules entry to the folder to measure.
 * Package entries are symlinks with pnpm, npm workspaces and `npm link`, so those are followed here.
 */
const resolvePackageDir = async (entry: Dirent, fullPath: string): Promise<string | undefined> => {
  if (entry.isDirectory()) {
    return fullPath;
  }

  if (entry.isSymbolicLink()) {
    try {
      const target = await realpath(fullPath);

      return (await stat(target)).isDirectory() ? target : undefined;
    } catch (error) {
      if (isMissingOrDenied(error)) {
        return undefined; // broken link
      }
      throw error;
    }
  }

  return undefined;
};

/** Lists the top-level packages in a node_modules folder, scoped packages included. */
export const listPackages = async (nodeModules: string): Promise<Array<PackageFolder>> => {
  const entries = await readDirSafe(nodeModules);
  const groups = await Promise.all(
    entries.map(async (entry): Promise<Array<PackageFolder>> => {
      // Skips .bin, .cache, .pnpm, .package-lock.json and other tool folders.
      if (entry.name.startsWith(".")) {
        return [];
      }

      const fullPath = path.join(nodeModules, entry.name);
      const dir = await resolvePackageDir(entry, fullPath);

      if (dir === undefined) {
        return [];
      }

      if (!entry.name.startsWith("@")) {
        return [{ name: entry.name, dir }];
      }

      const scoped = await readDirSafe(dir);
      const packages = await Promise.all(
        scoped.map(async (child) => {
          const childDir = await resolvePackageDir(child, path.join(dir, child.name));

          return childDir === undefined
            ? undefined
            : { name: `${entry.name}/${child.name}`, dir: childDir };
        }),
      );

      return packages.filter((pkg) => pkg !== undefined);
    }),
  );

  return groups.flat();
};

/** Whether a project folder has a package.json. */
export const hasPackageJson = async (projectDir: string): Promise<boolean> => {
  try {
    return (await stat(path.join(projectDir, "package.json"))).isFile();
  } catch (error) {
    if (isMissingOrDenied(error)) {
      return false;
    }
    throw error;
  }
};

/**
 * Reads the names of the packages a project depends on directly.
 * @param projectDir - The project folder, which holds package.json.
 * @param prod - Leave out devDependencies, keeping only what the project needs to run.
 */
export const readDirectDependencies = async (
  projectDir: string,
  prod = false,
): Promise<Set<string>> => {
  const raw = await readFile(path.join(projectDir, "package.json"), "utf8");
  const manifest = JSON.parse(raw) as Record<string, unknown>;
  const fields = prod
    ? ["dependencies", "optionalDependencies"]
    : ["dependencies", "devDependencies", "optionalDependencies"];
  const names = fields.flatMap((field) => {
    const deps = manifest[field];

    return deps !== null && typeof deps === "object" ? Object.keys(deps) : [];
  });

  return new Set(names);
};

/**
 * Finds a project's node_modules folder.
 * @param projectDir - The project folder.
 * @returns The path of its node_modules folder.
 * @throws {NodeModulesNotFoundError} When there is no node_modules folder, or it is not readable.
 */
export const findNodeModules = async (projectDir: string): Promise<string> => {
  const nodeModules = path.join(projectDir, "node_modules");
  let isFolder: boolean;

  try {
    isFolder = (await stat(nodeModules)).isDirectory();
  } catch (error) {
    if (isMissingOrDenied(error)) {
      throw new NodeModulesNotFoundError(projectDir);
    }
    throw error;
  }

  if (!isFolder) {
    throw new NodeModulesNotFoundError(projectDir);
  }

  return nodeModules;
};

/** Measures every package in a project's node_modules, largest first. */
export const scanProject = async (projectDir: string): Promise<Array<PackageSize>> => {
  const nodeModules = await findNodeModules(projectDir);
  const packages = await listPackages(nodeModules);
  const sized = (await measureFolders(packages)).map(({ name, size }) => ({ name, size }));

  return sized.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
};
