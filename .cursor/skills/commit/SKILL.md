---
name: commit
description: >-
  Commit the current branch (HEAD vs working tree) using message-de-commit
  `/mc -d` block 3. Use when the user types `/c`, or after this skill asked
  « Êtes-vous sûr » for a force-push and they reply oui or non. `-a` stages
  the whole working tree; `-p` pushes; `-p -ci` / `-p -sci` push with or
  without the PR CI (PR made ready / back to draft); `-p -f` force-with-lease
  only after oui on the next turn. Not `/mc` (message only). Not on the integration
  base (`main` by default, or base_branch from
  agents/integration-channel.yml) except `/init` on `main` only.
---

# Commit the current branch

`/c` **is** permission to `git commit` on the **current** branch. `/c -p` **is** permission to `git push`. `/c -p -f` **is** permission to `git push --force-with-lease` **only** after **oui** on the following turn. Never `.env`, `*.db`, `.venv/`, secrets. Do not switch branch.

`/` = this skill’s trigger. `-` = options. Treat `/c`, `-a`, `-p`, `-f`, `-ci`, `-sci` as whole tokens. Order of options does not matter.

**Base / protected:** resolve per `agents/docs/integration-channel.md` (*Résolution*).

## Follow-up (force-push pending)

If the previous turn of **this** skill asked « Êtes-vous sûr » for a force-push:

- The reply contains the whole word **oui** (any case) → `git push --force-with-lease` to the existing upstream (or `origin HEAD` if you must set upstream). Still refuse **protected** branches (`main` / `master` / **base**). Then stop.
- Anything else → no push. Say the force-push is cancelled. Stop.

Do not commit again on this turn.

## 1. Guards

1. `git branch --show-current` is **protected** → stop, **except** when the branch is `main` / `master` **and** the current user message is **`/init`** or **« Initialise le repo »** (that skill is the only allowed commit on `main`). Never commit on an integration **base** that is not `main`. Still refuse force-push to **protected** branches.
2. `-f` without `-p` → stop. Say `-f` only exists as `/c -p -f`. Same for `-ci` / `-sci` without `-p`, and `-ci` with `-sci` → stop.
3. Without `-a`: if the index is empty (`git diff --cached --quiet`) → stop. Say to stage files or pass `-a`.
4. Always unstage secrets (`.env`, `*.db`, `.venv/`, credential files) before committing, even if the user had staged them.

## 2. Message

Run skill **`message-de-commit`** as if the user had typed **`/mc -d`**. Use **block 3** (subject, blank line, body) as the commit message. Do not wait for a tweak. Do not print the three blocks.

If that skill says there is nothing to commit: stop.

## 3. Stage

- Without `-a`: leave the index as it is (after the secret unstage).
- With `-a`: `git add` the rest of the working tree (tracked modifications and untracked files), still excluding secrets.

## 4. Commit

```bash
git commit -m "$(cat <<'EOF'
<block 3>
EOF
)"
```

Done when `git status` shows the commit on HEAD. Reply with the short SHA and the subject.

## 5. Push

- No `-p`: stop after the commit.
- `-p` without `-f`: `git push` the current branch (`-u origin HEAD` if it has no upstream). No force. Then the CI option below, then stop.
- `-p` with `-f`: **do not push**. Ask in French: **Êtes-vous sûr ?** Then one short paragraph of what will run: `git push --force-with-lease` to `origin/<current-branch>`, which rewrites remote history. Tell them to reply **oui** to proceed. Wait.

**CI option** — only when the project's PR workflows skip their jobs on a draft (`grep -l draft .github/workflows/*.yml` finds the condition, and the repo variable it reads, if any, is on: `gh variable get CI_IGNORE_BROUILLONS` for the pack's templates). Otherwise `-ci` / `-sci` have no effect: say so, leave the PR state alone and push.

- `-sci` (sans CI): **before** the push, the open PR of the branch (`gh pr view --json number,isDraft`) is not a draft → `gh pr ready --undo`. The push then runs no job.
- `-ci` (avec CI): **before** the push, the PR is a draft → `gh pr ready`; the push then starts the CI on the new HEAD. Never after the push: the push's draft run and the ready run would race.
- Neither: the PR keeps its state (a draft PR runs no CI, a ready PR runs it).
- No open PR for the branch: say there is no PR CI to drive, push anyway.

Never write `[skip ci]` (or `[ci skip]`, `[no ci]`, `skip-checks: true`) in a commit message: the squash message keeps every commit message, so it would skip the CI and the publications of the push to **base**. Not even to quote or forbid it: GitHub reads the marker anywhere in the message. Name it without its brackets.

When the CI option applies, reply with the PR state after the push (draft = sans CI, ready = avec CI).

## Not this skill

- Propose a message without committing: skill `message-de-commit` (`/mc`).
- Ticket wrap (next child / Finalise): skill `encadrer-implement`.
