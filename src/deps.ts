import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

import { countOf } from "./format";
import type { Slice } from "./pie";
import {
  type PackageSize,
  findNodeModules,
  folderSize,
  isMissingOrDenied,
  readDirectDependencies,
} from "./scan";

export interface DependencyTotal extends PackageSize {
  /**
   * The packages only this dependency needs, largest first, each with its own size. `size` is the
   * dependency's own size plus all of these.
   */
  dependencies: Array<PackageSize>;
}

export interface SharedPackage extends PackageSize {
  /** The direct dependencies that need this package, in alphabetical order. */
  usedBy: Array<string>;
}

export interface DependencyTotals {
  /** Every installed direct dependency with the packages only it needs, largest first. */
  packages: Array<DependencyTotal>;
  /** Packages needed by more than one direct dependency, largest first. */
  shared: Array<SharedPackage>;
}

/** One installed package in the dependency graph. */
interface PackageNode {
  name: string;
  /** The version from its package.json, when it has one. */
  version?: string;
  /** Real folders of the dependencies that could be found. */
  deps: Array<string>;
  /** The package's own size, without its nested node_modules; 0 until measured. */
  size: number;
}

/**
 * Looks up a package in the graph. Every folder looked up comes from the graph itself, so the
 * fallback, which only satisfies the type checker, never runs.
 */
/* v8 ignore next */
const nodeOf = (graph: ReadonlyMap<string, PackageNode>, dir: string): PackageNode =>
  graph.get(dir) ?? { name: dir, deps: [], size: 0 };

/** The fields of a package.json whose packages are installed for the package to use. */
const DEPENDENCY_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies"];

/** What `readManifest` reads from a package.json. */
interface Manifest {
  name: string;
  version?: string;
  deps: Array<string>;
}

/**
 * Reads a package's name, version and the names of the packages it depends on. A missing or
 * broken package.json counts as a package with no version and no dependencies.
 * @param dir - The package's folder.
 * @param fallbackName - The name to use when package.json has none.
 */
const readManifest = async (dir: string, fallbackName: string): Promise<Manifest> => {
  let manifest: Record<string, unknown>;

  try {
    manifest = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8")) as Record<
      string,
      unknown
    >;
  } catch {
    return { name: fallbackName, deps: [] };
  }

  const deps = DEPENDENCY_FIELDS.flatMap((field) => {
    const value = manifest[field];

    return value !== null && typeof value === "object" ? Object.keys(value) : [];
  });
  const name = typeof manifest.name === "string" ? manifest.name : fallbackName;
  const version = typeof manifest.version === "string" ? manifest.version : undefined;

  return { name, version, deps: [...new Set(deps)] };
};

/**
 * Finds the real folder of a package the way Node does: in `node_modules` next to the requiring
 * folder, then in each folder above it.
 * @param fromDir - The real folder of the package (or project) that needs it.
 * @param name - The package name, including the scope for scoped packages.
 * @returns The package's real folder, or undefined when it is not installed.
 */
export const resolvePackage = async (
  fromDir: string,
  name: string,
): Promise<string | undefined> => {
  let dir = fromDir;

  for (;;) {
    if (path.basename(dir) !== "node_modules") {
      try {
        const target = await realpath(path.join(dir, "node_modules", name));

        if ((await stat(target)).isDirectory()) {
          return target;
        }
      } catch (error) {
        if (!isMissingOrDenied(error) && (error as NodeJS.ErrnoException).code !== "ENOTDIR") {
          throw error;
        }
      }
    }

    const parent = path.dirname(dir);

    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
};

/**
 * Adds up a package's own files: everything in its folder except its nested `node_modules`, whose
 * packages are measured as packages of their own.
 */
export const ownSize = (dir: string): Promise<number> => folderSize(dir, "node_modules");

/**
 * Reads the dependency graph reachable from some packages, one layer at a time.
 * @param roots - The real folders to start from, with the names they were found under.
 * @returns Every reachable package, keyed by its real folder.
 */
const readGraph = async (roots: ReadonlyMap<string, string>): Promise<Map<string, PackageNode>> => {
  const graph = new Map<string, PackageNode>();
  let layer: Array<readonly [string, string]> = [...roots];

  while (layer.length > 0) {
    // A Map drops packages found more than once in the same layer.
    const fresh = [...new Map(layer.filter(([dir]) => !graph.has(dir)))];

    for (const [dir, name] of fresh) {
      graph.set(dir, { name, deps: [], size: 0 });
    }

    const found = await Promise.all(
      fresh.map(async ([dir, fallbackName]) => {
        const manifest = await readManifest(dir, fallbackName);
        const resolved = await Promise.all(
          manifest.deps.map(async (dep) => [await resolvePackage(dir, dep), dep] as const),
        );
        const deps = resolved.filter(
          (entry): entry is readonly [string, string] => entry[0] !== undefined,
        );

        graph.set(dir, { ...manifest, deps: deps.map(([depDir]) => depDir), size: 0 });

        return deps;
      }),
    );

    layer = found.flat();
  }

  return graph;
};

/**
 * Lists the packages a direct dependency needs, without going into other direct dependencies:
 * what those need is counted toward them.
 * @param rootDir - The direct dependency's real folder.
 * @param graph - The dependency graph.
 * @param rootDirs - The real folders of every direct dependency.
 */
const reachableFrom = (
  rootDir: string,
  graph: ReadonlyMap<string, PackageNode>,
  rootDirs: ReadonlySet<string>,
): Set<string> => {
  const seen = new Set<string>();
  const queue = [...nodeOf(graph, rootDir).deps];

  for (let dir = queue.pop(); dir !== undefined; dir = queue.pop()) {
    if (seen.has(dir) || rootDirs.has(dir)) {
      continue;
    }
    seen.add(dir);
    queue.push(...nodeOf(graph, dir).deps);
  }

  return seen;
};

/** Sorts packages largest first, then by name. */
const bySize = (a: PackageSize, b: PackageSize): number =>
  b.size - a.size || a.name.localeCompare(b.name);

/**
 * Measures each direct dependency of a project together with the packages only it needs.
 * Packages needed by more than one direct dependency are listed separately as shared.
 * @param projectDir - The project folder, which holds package.json and node_modules.
 * @param prod - Leave out devDependencies, counting only what the project needs to run.
 * @throws {NodeModulesNotFoundError} When the project has no node_modules folder.
 */
export const scanDependencyTotals = async (
  projectDir: string,
  prod = false,
): Promise<DependencyTotals> => {
  await findNodeModules(projectDir);

  const projectReal = await realpath(projectDir);
  const directNames = [...(await readDirectDependencies(projectDir, prod))];
  const roots = new Map<string, string>();

  for (const name of directNames) {
    const dir = await resolvePackage(projectReal, name);

    if (dir !== undefined && !roots.has(dir)) {
      roots.set(dir, name);
    }
  }

  const graph = await readGraph(roots);
  const rootDirs = new Set(roots.keys());
  const users = new Map<string, Array<string>>();

  for (const [rootDir, rootName] of roots) {
    for (const dir of reachableFrom(rootDir, graph, rootDirs)) {
      users.set(dir, [...(users.get(dir) ?? []), rootName]);
    }
  }

  await Promise.all(
    [...graph].map(async ([dir, node]) => {
      node.size = await ownSize(dir);
    }),
  );

  const sizeOf = (dir: string): PackageSize => {
    const { name, version, size } = nodeOf(graph, dir);

    return { name, version, size };
  };
  const exclusive = new Map<string, Array<PackageSize>>();
  const shared: Array<SharedPackage> = [];

  for (const [dir, usedBy] of users) {
    const [only] = usedBy;

    if (usedBy.length === 1 && only !== undefined) {
      exclusive.set(only, [...(exclusive.get(only) ?? []), sizeOf(dir)]);
    } else {
      shared.push({
        ...sizeOf(dir),
        usedBy: usedBy.toSorted((a, b) => a.localeCompare(b)),
      });
    }
  }

  const packages = [...roots].map(([rootDir, rootName]): DependencyTotal => {
    const dependencies = (exclusive.get(rootName) ?? []).sort(bySize);
    const { version, size: ownBytes } = nodeOf(graph, rootDir);
    const size = dependencies.reduce((sum, dep) => sum + dep.size, ownBytes);

    return { name: rootName, version, size, dependencies };
  });

  return { packages: packages.sort(bySize), shared: shared.sort(bySize) };
};

/**
 * Turns one list of packages into chart slices, largest first. Copies of a package with the same
 * name and version, which a package manager can install in several folders, become one slice
 * such as "magic-string (2 copies)", with their sizes added up. When a name comes in more than
 * one version, the version is added to tell them apart, as in "lodash@4.17.21".
 * @param items - The packages of one list; shared packages also say which dependencies use them.
 * @returns One slice per package, or per set of copies.
 */
export const packageSlices = (
  items: ReadonlyArray<PackageSize & { usedBy?: ReadonlyArray<string> }>,
): Array<Slice> => {
  const firstVersion = new Map<string, string | undefined>();
  const severalVersions = new Set<string>();

  for (const { name, version } of items) {
    if (!firstVersion.has(name)) {
      firstVersion.set(name, version);
    } else if (firstVersion.get(name) !== version) {
      severalVersions.add(name);
    }
  }

  const groups = new Map<
    string,
    { item: PackageSize; size: number; count: number; usedBy: Set<string> }
  >();

  for (const item of items) {
    const key = JSON.stringify([item.name, item.version]);
    const group = groups.get(key) ?? { item, size: 0, count: 0, usedBy: new Set<string>() };

    group.size += item.size;
    group.count += 1;
    for (const user of item.usedBy ?? []) {
      group.usedBy.add(user);
    }
    groups.set(key, group);
  }

  return [...groups.values()]
    .map(({ item: { name, version }, size, count, usedBy }): Slice => {
      const named =
        severalVersions.has(name) && version !== undefined ? `${name}@${version}` : name;
      const label = count > 1 ? `${named} (${count} copies)` : named;
      const users = [...usedBy].sort((a, b) => a.localeCompare(b));

      return users.length > 0
        ? { label, size, note: `used by ${users.join(", ")}` }
        : { label, size };
    })
    .sort((a, b) => b.size - a.size || a.label.localeCompare(b.label));
};

/**
 * Turns dependency totals into chart slices. A dependency's slice opens into its own files and
 * the packages only it needs; the "shared" slice opens into the shared packages, each noting
 * which direct dependencies use it.
 * @param totals - The result of `scanDependencyTotals`.
 * @returns One slice per direct dependency, plus a "shared" slice when anything is shared.
 */
export const totalsToSlices = (totals: DependencyTotals): Array<Slice> => {
  const slices = totals.packages.map((item): Slice => {
    if (item.dependencies.length === 0) {
      return { label: item.name, size: item.size };
    }

    const depsSize = item.dependencies.reduce((sum, dep) => sum + dep.size, 0);
    const children: Array<Slice> = [
      { label: `${item.name} (own files)`, size: item.size - depsSize },
      ...packageSlices(item.dependencies),
    ];

    return {
      label: item.name,
      size: item.size,
      children,
      title: `${item.name}: own files and dependencies used only by it`,
    };
  });

  if (totals.shared.length > 0) {
    const children = packageSlices(totals.shared);

    slices.push({
      label: `shared (${countOf(totals.shared.length, "package")})`,
      title: "shared: what more than one of your dependencies needs",
      size: children.reduce((sum, child) => sum + child.size, 0),
      children,
    });
  }

  return slices;
};
