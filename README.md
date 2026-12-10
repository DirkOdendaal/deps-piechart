# pkg-pie

See what's taking up space in `node_modules`, as a colored pie chart in your terminal.

![pkg-pie showing the twelve largest packages in a project as a colored pie chart, with a list of names, sizes and percentages](docs/screenshot.png)

pkg-pie measures every installed package, lists the largest ones with their size and share of
the total, and draws them as a pie chart. In a terminal you can move through the list with the
arrow keys, and open the "other" slice to see what's inside it.

## Usage

Run it in any project folder that has a `node_modules` folder:

```sh
npx pkg-pie
```

Or point it at another project:

```sh
npx pkg-pie path/to/project
```

To install it as a command:

```sh
npm install --global pkg-pie
```

Requires Node.js 24 or newer.

## Interactive mode

In a terminal, pkg-pie starts in interactive mode:

| Key | Action |
| --- | --- |
| <kbd>↑</kbd> / <kbd>↓</kbd> or <kbd>k</kbd> / <kbd>j</kbd> | Select a package; its slice grows outward |
| <kbd>Home</kbd> / <kbd>End</kbd> | Jump to the first or last package |
| <kbd>Enter</kbd> or <kbd>→</kbd> | Open the selected slice as a pie of its own, when it has parts |
| <kbd>←</kbd>, <kbd>Backspace</kbd> or <kbd>Esc</kbd> | Go back out of an opened slice |
| <kbd>q</kbd> (or <kbd>Esc</kbd> at the top) | Quit |

"Other" can be opened again inside itself, so you can work your way down to the smallest
packages. With `--direct`, you can also open:

- a dependency, to see its own files and each package only it needs;
- "shared", to see the shared packages; selecting one shows which of your dependencies use it.

Inside an opened slice, the list shows each part's share of that slice and of everything. The
key hint shows "enter open" only when the selected slice can be opened.

Interactive mode turns itself off when the output is piped or redirected, in CI, or with
`--json`. Use `--static` to print the chart and exit.

## Options

| Option | Description | Default |
| --- | --- | --- |
| `[directory]` | Project folder that contains `node_modules` | Current folder |
| `-n, --slices <n>` | Number of slices, including "other" (2–12) | 8 |
| `-r, --radius <n>` | Pie radius in terminal rows (3–20) | 8 |
| `-o, --hole <n>` | Donut hole radius in rows, from 0 (solid pie) to radius − 2 | 0 |
| `-g, --grow <n>` | How many rows the selected slice grows in interactive mode (1–3) | 1 |
| `-d, --direct` | Show only the packages listed in your `package.json`, each with everything only it needs (see [below](#direct-dependencies)) | Off |
| `-s, --static` | Print the chart and exit (same as `--no-interactive`) | Off |
| `--json` | Print the sizes as JSON instead of a chart | Off |
| `--color`, `--no-color` | Force colors on or off | Automatic |
| `-h, --help` | Show the help | |
| `-v, --version` | Show the version | |

In interactive mode, a radius too big for the window is reduced to fit, and the key hint says
so.

### Examples

Show what each of your own dependencies costs, as a donut with 12 slices:

```sh
npx pkg-pie --direct --slices 12 --hole 3
```

Use the sizes in a script:

```sh
npx pkg-pie --json
```

```json
{
  "directory": "/home/you/project",
  "total": 49409044,
  "packages": [
    { "name": "typescript", "size": 24346827 },
    { "name": "prettier", "size": 11486965 }
  ]
}
```

Sizes in the JSON output are in bytes. With `--direct`, each package also lists the
`dependencies` only it needs, and a `shared` list gives the packages several of them need,
with `usedBy` naming which.

## How sizes are measured

- Each top-level package in `node_modules` is measured, scoped packages (`@scope/name`)
  included. A package's size is the total size of all its files, including its own nested
  `node_modules`.
- Tool folders such as `.bin` and `.cache` are skipped.
- Linked packages (pnpm, npm workspaces, `npm link`) are followed to where they really live.
- Sizes are the files' byte counts, not the space they take on disk, and use decimal units
  (1 kB = 1000 bytes), as npm does.

### Direct dependencies

With `--direct`, each slice is one package from your `package.json` (`dependencies`,
`devDependencies` and `optionalDependencies`) plus everything it needs that none of your other
direct dependencies need:

- Dependencies are found the way Node finds them: a package's own nested `node_modules` first,
  then the folders above it. `dependencies`, `optionalDependencies` and `peerDependencies` are
  followed; packages that aren't installed are skipped.
- A package that several of your direct dependencies need goes into one "shared" slice, so
  nothing is counted twice and the slices add up to the total.
- When one of your direct dependencies needs another, what that other one needs counts toward
  it, not as shared.
- Installed packages that none of your direct dependencies need aren't shown.

Known limits:

- With pnpm, only packages linked at the top of `node_modules` are shown, so packages that
  are only indirect dependencies don't appear. Use `--direct` to count them too.
- A file shared between packages through a hard link (pnpm does this) counts once for every
  package that contains it.

## Colors

The chart uses the 256-color palette and half-block characters (`▀`), which give it twice the
vertical detail. Without colors, each slice is drawn with its own character (`#`, `@`, `%`,
…) instead.

Colors are on when printing to a terminal and off otherwise. The
[`NO_COLOR`](https://no-color.org) and `FORCE_COLOR` environment variables are respected, and
`--color` or `--no-color` override everything.

The pie assumes terminal cells are twice as tall as they are wide. In most terminals it comes
out round; with a font or line spacing that makes cells taller, it looks slightly oval.

## Contributing

```sh
git clone https://github.com/DirkOdendaal/pkg-pie.git
cd pkg-pie
npm install
npm run dev -- --help
```

| Script | What it does |
| --- | --- |
| `npm run dev -- [options]` | Run the CLI from source |
| `npm test` | Run the tests (Vitest) |
| `npm run test:watch` | Re-run tests on save |
| `npm run test:coverage` | Tests with a coverage report |
| `npm run typecheck` | Type-check with TypeScript |
| `npm run lint` / `npm run lint:fix` | Lint and format (ESLint with Prettier) |
| `npm run build` | Build `dist/cli.js` with tsup |

Conventions:

- Every function and class in `src/` needs a doc comment; ESLint enforces it.
- Branches are named `feat/…`, `fix/…`, `chore/…` or `sec/…`, and commit messages start with
  the same type, like `feat: add a size filter`.
- `main` has a linear history: pull requests are merged with "Rebase and merge".

## License

[MIT](LICENSE)
