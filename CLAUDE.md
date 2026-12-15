# deps-piechart

CONTRIBUTING.md has the setup, scripts and conventions; the `git` skill has the branch and commit rules.

## Checks

- `npm run check` runs every check: type check, lint, tests with 100% coverage, then the build. Run it after changing code or config. The pre-push hook runs it as well.
- The pre-commit hook lints the staged files with `eslint --fix` and type-checks the project. Never skip a hook with `--no-verify`; fix what it reports.
- When asked only to check, report one line per check (passed or failed) and, for each failure, the first relevant error with its file and line. Don't fix failures unless asked to.
- `prettier/prettier` lint errors are formatting only: fix them with `npm run lint:fix`, not by hand.
- Coverage below 100% fails with `ERROR: Coverage for … does not meet global threshold`, and the table lists the uncovered lines. The fix is a test. See CONTRIBUTING.md for when `/* v8 ignore next */` is allowed.
- After a build, the first line of `dist/cli.js` should be `#!/usr/bin/env node`.
