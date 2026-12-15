# deps-piechart

[![npm version](https://img.shields.io/npm/v/deps-piechart)](https://www.npmjs.com/package/deps-piechart)

See what's taking up space in `node_modules`, as a colored pie chart in your terminal.

![deps-piechart in a terminal: moving down the list of dependencies grows each slice outward, opening "shared" shows the packages several dependencies use, and opening vitest shows its own files and the packages only it needs](docs/demo.gif)

deps-piechart shows what each dependency in your `package.json` really costs: its own files plus
everything it pulls in that nothing else needs. What several dependencies share gets a slice of
its own, so nothing is counted twice. In a terminal you can move through the list with the
arrow keys and open a slice to see what's inside it.

## Usage

Run it in any project folder that has a `node_modules` folder:

```sh
npx deps-piechart
```

Or point it at another project:

```sh
npx deps-piechart path/to/project
```

To install it as a command:

```sh
npm install --global deps-piechart
```

Requires Node.js 22.4 or newer.

## Interactive mode

In a terminal, deps-piechart starts in interactive mode:

| Key | Action |
| --- | --- |
| <kbd>↑</kbd> / <kbd>↓</kbd> or <kbd>k</kbd> / <kbd>j</kbd> | Select a package; its slice grows outward |
| <kbd>Home</kbd> / <kbd>End</kbd> | Jump to the first or last package |
| <kbd>Enter</kbd> or <kbd>→</kbd> | Open the selected slice as a pie of its own, when it has parts |
| <kbd>←</kbd>, <kbd>Backspace</kbd> or <kbd>Esc</kbd> | Go back out of an opened slice |
| <kbd>q</kbd> (or <kbd>Esc</kbd> at the top) | Quit |

You can open:

- a dependency, to see its own files and each package only it needs;
- "shared", to see the shared packages; selecting one shows which of your dependencies use it;
- "other", to see the smaller slices. "Other" can be opened again inside itself, so you can
  work your way down to the smallest packages.

Slices too thin to draw at the chart's size also go into "other", even when there are fewer
than `--slices`. "Other" is always drawn wide enough to see and select, so it can look a little
bigger than its share; the list shows its real size.

Inside an opened slice, a heading above the list names it, such as "vitest: own files and
dependencies used only by it", and the list shows each part's share of that slice and of everything. The
key hint shows "enter open" only when the selected slice can be opened.

Interactive mode turns itself off when the output is piped or redirected, in CI, or with
`--json`. Use `--static` to print the chart and exit.

## Options

| Option | Description | Default |
| --- | --- | --- |
| `[directory]` | Project folder that contains `node_modules` | Current folder |
| `-n, --slices <n>` | Most slices to show, including "other" (2–12) | 8 |
| `-r, --radius <n>` | Pie radius in terminal rows (3–20) | 8 |
| `-o, --hole <n>` | Donut hole radius in rows, from 0 (solid pie) to radius − 2 | 0 |
| `-g, --grow <n>` | How many rows the selected slice grows in interactive mode (1–3) | 1 |
| `-p, --prod` | Count only `dependencies`, not `devDependencies`: what your project needs to run | Off |
| `-f, --flat` | Show every folder in `node_modules` as its own slice (see [below](#flat-view)) | Off |
| `-s, --static` | Print the chart and exit (same as `--no-interactive`) | Off |
| `--json` | Print the sizes as JSON instead of a chart | Off |
| `--color`, `--no-color` | Force colors on or off | Automatic |
| `-h, --help` | Show the help | |
| `-v, --version` | Show the version | |

In interactive mode, a radius too big for the window's height or width is reduced to fit. Lines
too long for the window are cut off with "…".

### Examples

Show what your project needs to run, as a donut with 12 slices:

```sh
npx deps-piechart --prod --slices 12 --hole 3
```

Use the sizes in a script:

```sh
npx deps-piechart --json
```

```json
{
  "directory": "/home/you/project",
  "total": 143160632,
  "packages": [
    {
      "name": "vitest",
      "version": "5.1.2",
      "size": 43372166,
      "dependencies": [
        { "name": "@rolldown/binding-win32-x64-msvc", "version": "1.4.0", "size": 25584581 },
        { "name": "lightningcss-win32-x64-msvc", "version": "1.33.0", "size": 9501288 }
      ]
    }
  ],
  "shared": [
    {
      "name": "@esbuild/win32-x64",
      "version": "0.28.2",
      "size": 11695109,
      "usedBy": ["tsup", "tsx", "vitest"]
    }
  ]
}
```

The lists are shortened here. Sizes in the JSON output are in bytes. Each package lists the `dependencies` only it needs, and
`shared` lists the packages several of them need, with `usedBy` naming which. Each package has
the `version` from its package.json, or no `version` when it has none. With `--flat`, `packages`
has only names and sizes, and there is no `shared`.

## How sizes are measured

Each slice is one package from your `package.json` (`dependencies`, `devDependencies` and
`optionalDependencies`, or without `devDependencies` with `--prod`) plus everything it needs
that none of your other direct dependencies need:

- Dependencies are found the way Node finds them: a package's own nested `node_modules` first,
  then the folders above it. `dependencies`, `optionalDependencies` and `peerDependencies` are
  followed; packages that aren't installed are skipped.
- A package that several of your direct dependencies need goes into one "shared" slice, so
  nothing is counted twice and the slices add up to the total.
- When one of your direct dependencies needs another, what that other one needs counts toward
  it, not as shared.
- Installed packages that none of your direct dependencies need aren't shown.
- A package installed in more than one version shows each copy, with its version added to the
  name (such as `lodash@4.17.21`) so you can tell them apart.
- Linked packages (pnpm, npm workspaces, `npm link`) are followed to where they really live.
- A file hard-linked into several packages (pnpm does this for copies of a package and for
  files that versions of a package have in common) counts once, its size split evenly between
  the packages that hold it, in this view and the flat one.
- Sizes are the files' byte counts, not the space they take on disk, and use decimal units
  (1 kB = 1000 bytes), as npm does.

### Flat view

With `--flat`, or when the folder has no `package.json`, each folder at the top of
`node_modules` is its own slice, whether you installed it or something else pulled it in:

- Scoped packages (`@scope/name`) are included. A package's size is the total size of all its
  files, including its own nested `node_modules`.
- Tool folders such as `.bin` and `.cache` are skipped.
- With pnpm, only packages linked at the top of `node_modules` are shown, so packages that are
  only indirect dependencies don't appear.

Known limit: where pnpm clones files instead of hard-linking them (macOS APFS, Windows Dev
Drives), each clone is a file of its own and counts for every package that contains it.

## Colors

The chart uses the 256-color palette and half-block characters (`▀`), which give it twice the
vertical detail. Without colors, each slice is drawn with its own character (`#`, `@`, `%`,
…) instead.

Colors are on when printing to a terminal and off otherwise. The
[`NO_COLOR`](https://no-color.org) and `FORCE_COLOR` environment variables are respected, and
`--color` or `--no-color` override everything.

The pie assumes terminal cells are twice as tall as they are wide. In most terminals it comes
out round; with a font or line spacing that makes cells taller, it looks slightly oval.

## Feedback

deps-piechart is new, and feedback shapes what comes next. Open an issue to:

- [Report a bug](https://github.com/DirkOdendaal/deps-piechart/issues/new?template=bug_report.yml),
  such as a crash or sizes that look wrong
- [Suggest a feature](https://github.com/DirkOdendaal/deps-piechart/issues/new?template=feature_request.yml)
- [Share feedback](https://github.com/DirkOdendaal/deps-piechart/issues/new?template=feedback.yml):
  how you use it, what you liked, what confused you

A screenshot of the chart for your own project is always welcome.

## Contributing

Pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the scripts, the
conventions and how pull requests are reviewed and merged.

## License

[MIT](LICENSE)
