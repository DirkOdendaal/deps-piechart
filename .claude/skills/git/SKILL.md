---
name: git
description: Branch naming and commit message conventions for pkg-pie. Use whenever creating a branch, writing a commit message, or committing changes in this repo.
---

# Git conventions for pkg-pie

## Branches

Name every branch `<type>/<short-description>`, with the description in lowercase kebab-case:

| Type | Use for | Example |
|---|---|---|
| `feat/` | New features | `feat/ascii-pie-chart` |
| `fix/` | Bug fixes | `fix/scoped-package-sizes` |
| `chore/` | Reworks, refactors, tooling, config, dependency updates, docs, tests | `chore/eslint-setup` |
| `sec/` | Security fixes and audit patches (`npm audit`, vulnerable dependencies) | `sec/bump-esbuild` |

- Work on a branch, never directly on `master`. The one exception is the repo's very first commit.
- Create the branch from an up-to-date `master` before making changes.
- If the work doesn't clearly fit one type, ask the user which type to use.

## Commit messages

Use the same types as the branches, as a prefix with a colon:

```text
feat: draw the pie chart with colored slices
fix: count scoped packages under @scope folders
chore: add vitest coverage reporting
sec: update esbuild to patch a reported vulnerability
```

- The summary line is lowercase after the prefix, in the imperative mood ("add", not "added"), with no trailing period, and at most about 72 characters.
- Add a body after a blank line when the reason for the change isn't obvious from the summary.
- One logical change per commit. A commit's type normally matches its branch's type, but a `feat/` branch may also contain `chore:` or `fix:` commits.
- Don't add a `Co-Authored-By` trailer or any other Claude attribution line.

## Before committing

1. Run the `check` skill. Don't commit if the type check, lint or build fails. While `__tests__/` is empty, "No test files found" is fine.
2. Review `git status` and the staged diff. Never commit `node_modules/`, `dist/`, `coverage/`, `.env` files or `.claude/settings.local.json`.
3. Push, open pull requests, or merge only when the user asks.
