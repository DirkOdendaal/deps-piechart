---
name: check
description: Run every quality check for deps-piechart (type check, lint, tests with 100% coverage, build) and report the results. Use after changing code or config, before committing, or when asked to "check", "verify" or "make sure everything passes".
---

# Check deps-piechart

Run these from the project root, in this order. Run all four even if one fails, so the report is complete.

1. `npm run typecheck`: TypeScript, with `tsc` in no-emit mode
2. `npm run lint`: ESLint, which also runs Prettier and import sorting
3. `npm run test:coverage`: Vitest with a coverage report. It fails unless statements, branches, functions and lines are all at 100%.
4. `npm run build`: tsup, which writes `dist/cli.js`

## Reading the results

- **Lint errors from `prettier/prettier`** are formatting only. Fix them with `npm run lint:fix`, then re-run the lint. Don't hand-edit formatting.
- **`No test files found`** from Vitest means `__tests__/` holds no `*.test.ts` files yet. Report it as "no tests yet", not as a failure, as long as the project has no tests.
- **Coverage below 100%** shows as `ERROR: Coverage for branches (…) does not meet global threshold (100%)`, and the table lists each file's uncovered lines. Report it as a failure with those files and lines. The fix is a test for the uncovered code. Only code that can never run, such as a fallback the type checker requires, may be marked with a `/* v8 ignore next */` comment instead, with a comment above it saying why it can't run.
- **A fully covered run** prints `No files with missing coverage.` and 100% for all four lines of the summary.
- **The build** should print `dist\cli.js` and `Build success`. Afterwards, check that the first line of `dist/cli.js` is `#!/usr/bin/env node`.

## Report

Give one line per check (passed or failed), and for each failure, the first relevant error with its file and line. Don't fix failures unless the user asked for fixes; fixing on your own goes beyond a check.
