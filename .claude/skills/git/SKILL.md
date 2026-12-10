---
name: git
description: Branch naming, commit message and rebase-merge conventions for deps-piechart. Use whenever creating a branch, writing a commit message, committing, pulling, or merging a branch in this repo.
---

# Git conventions for deps-piechart

## Branches

Name every branch `<type>/<short-description>`, with the description in lowercase kebab-case:

| Type | Use for | Example |
|---|---|---|
| `feat/` | New features | `feat/ascii-pie-chart` |
| `fix/` | Bug fixes | `fix/scoped-package-sizes` |
| `chore/` | Reworks, refactors, tooling, config, dependency updates, docs, tests | `chore/eslint-setup` |
| `sec/` | Security fixes and audit patches (`npm audit`, vulnerable dependencies) | `sec/bump-esbuild` |

- Work on a branch, never directly on `main`. The one exception is the repo's very first commit.
- Create the branch from an up-to-date `main` before making changes.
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

## Merging: rebase only, never a merge commit

History on `main` stays linear. Never create a merge commit.

1. Update the branch onto the latest `main`: `git rebase main` (or `git pull --rebase` when it tracks a remote). Resolve conflicts commit by commit during the rebase.
2. Run the `check` skill again after the rebase.
3. Bring it into `main` as a fast-forward: `git switch main`, then `git merge --ff-only <branch>`. If the fast-forward is refused, rebase again; never fall back to a plain `git merge`.
4. Delete the merged branch: `git branch -d <branch>`.

- When pulling, always rebase (`git pull --rebase`), never merge.
- On GitHub, use "Rebase and merge", not "Create a merge commit".
- A rebased branch that was already pushed needs `git push --force-with-lease`, never plain `--force`. Never force-push `main`.
