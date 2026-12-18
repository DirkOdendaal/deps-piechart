# Contributing to deps-piechart

Thanks for wanting to help. Bug reports, ideas and pull requests are all welcome.

## Before you start

- **Bugs, ideas and feedback** go in an
  [issue](https://github.com/DirkOdendaal/deps-piechart/issues/new/choose). The forms ask for
  what's needed to act on it.
- **Small fixes**, such as a typo or a clear bug with an obvious fix, can go straight to a pull
  request.
- **Bigger changes**, such as a new option or a change to how sizes are counted, should start as
  an issue, so we can agree on the approach before you spend time on it.

## Setup

You need Node.js 24 or newer to develop (the build and test tools need it). The published
CLI itself runs on Node.js 22.4 or newer.

```sh
git clone https://github.com/<your-username>/deps-piechart.git
cd deps-piechart
npm install
npm run dev -- --help
```

Clone your fork if you don't have write access to this repository; see
[Pull requests](#pull-requests).

| Script | What it does |
| --- | --- |
| `npm run dev -- [options]` | Run the CLI from source |
| `npm test` | Run the tests (Vitest) |
| `npm run test:watch` | Re-run tests on save |
| `npm run test:coverage` | Tests with a coverage report; fails below 100% |
| `npm run typecheck` | Type-check with TypeScript |
| `npm run lint` / `npm run lint:fix` | Lint and format (ESLint with Prettier) |
| `npm run build` | Build `dist/cli.js` with tsup |
| `npm run check` | Every check: type check, lint, tests with coverage, build |

`npm install` also sets up two git hooks with [husky](https://typicode.github.io/husky/):

- **pre-commit** lints and formats the files you staged (fixing what it can) and type-checks
  the project.
- **pre-push** runs `npm run check`.

## Where things are

| File | What it does |
| --- | --- |
| `src/cli.ts` | Entry point for the `deps-piechart` command |
| `src/run.ts` | Parses options and ties the rest together |
| `src/scan.ts` | Measures package folders in `node_modules` |
| `src/deps.ts` | Works out what each dependency owns and what is shared |
| `src/pie.ts` | Draws the pie and the legend |
| `src/interactive.ts` | Interactive mode: keys, selection and opening slices |
| `src/format.ts` | Formats sizes and percentages |
| `__tests__/` | One test file per source file, plus shared helpers |

## Conventions

- **Doc comments:** every function and class in `src/` needs one; ESLint enforces it.
- **Formatting:** Prettier, run through ESLint. `npm run lint:fix` fixes formatting and import
  order; don't format by hand.
- **Tests cover 100% of `src/`:** every statement, branch, function and line.
  `npm run test:coverage` fails below that. Code that can never run, such as a fallback only the
  type checker needs, is marked with `/* v8 ignore next */` and a comment saying why; anything
  else gets a test.
- **Branch names** start with a type: `feat/…` for new features, `fix/…` for bug fixes,
  `sec/…` for security fixes, and `chore/…` for everything else (refactors, tooling, docs,
  tests, dependency updates). Use lowercase kebab-case, like `fix/scoped-package-sizes`.
- **Commit messages** start with the same type, then a short lowercase summary in the
  imperative mood with no trailing period, like `feat: add a size filter`. Add a body after a
  blank line when the reason for the change isn't obvious. Keep one logical change per commit.

## Pull requests

1. Fork the repository, or, if you're a collaborator, push a branch to it directly.
2. Make your change on a branch named as above.
3. Run every check before you push with `npm run check`. The pre-push hook does this for you.

4. Open a pull request against `main`. Say what it changes and why, and link the issue if there
   is one. For a change to the chart, a screenshot of before and after helps.

What happens next:

- **CI** runs `npm run check` on every pull request. If this is your first contribution,
  the run waits until a maintainer approves it.
- **Review:** every pull request needs the maintainer's approval, and pushing new commits asks
  for a fresh one.
- **Merging:** `main` keeps a linear history, so pull requests are merged with "Rebase and
  merge". If `main` has moved on, rebase your branch onto it (`git rebase main`) rather than
  merging `main` into your branch.

## Releases

The maintainer publishes releases to npm; contributors don't need to bump the version or edit
anything for a release.

## Updating the demo GIF and screenshot

`docs/demo.gif` in the README, and the still `docs/screenshot.png`, are recorded together with
[VHS](https://github.com/charmbracelet/vhs) from `docs/demo.tape`. If your change alters how the
chart looks, you can record them again:

```sh
npm run build
vhs docs/demo.tape
```

The tape uses PowerShell; on macOS or Linux, change `Set Shell` and the hidden setup line to
suit your shell.
