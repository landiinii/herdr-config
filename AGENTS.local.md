# Local Herdr setup notes

Personal Herdr customizations are tracked in `~/repos/herdr-config`.

- Edit custom layouts, mods, `keys.json`, `settings.json`, `programs.json`, `agents.json`, `naming/`, and this file inside `~/repos/herdr-config`.
- Run `~/repos/herdr-config/apply.sh` (or `./apply.sh`) to copy everything into `~/.config/herdr-app` and validate mods with `herdr-app check`. Idempotent — re-run after every edit.
- `./apply.sh pull` brings changes made in Herdr's Settings UI back into the repo before committing.
- `./sync.sh` is a back-compat alias for `apply.sh`.

## New machine

```bash
git clone <this-repo> ~/repos/herdr-config
cd ~/repos/herdr-config
./apply.sh
```

Requires `python3` on PATH for worktree naming (`naming/name-slug.sh`).

## Current customizations
- Active custom layout: `layouts/repo-grouped.json` (cloned from `main`), pointing to `mods/sheet-side-repos/`.
- `settings.json` → `worktrees.directory`: `~/repos/.worktrees` (checkouts at `~/repos/.worktrees/<repo>/<name>`). Existing checkouts are not moved.
- `mods/sheet-side-repos/repo-picker.js`: `+` next to Spaces opens a searchable dialog over `~/repos` (preventing duplicate repo spaces, with Browse folder and Plain space fallbacks).
- `mods/sheet-side-repos/worktree-picker.js`: Prompt-first new worktree under a repo space (YAKE slug → folder/branch, preferred agent + task). Also lists/opens existing linked worktrees. Repo-space `+` is unchanged.
- Linked worktree rows: hover **X** opens a close dialog (optional delete worktree / delete branch). Right-click menu no longer has Close or Remove for linked worktrees.
- `programs.json`: full-access `run` overrides for antigravity, cursor, codex, opencode, gemini (no grok entry).
- `agents.json`: preference order for the worktree create dialog default agent (first installed wins), and per-agent `promptFlags` (e.g. antigravity `-i` instead of Herdr's trailing `task`). Branch prefix is resolved dynamically (`github.user` → `gitlab.user` → GitHub noreply email → `gh api user`); optional `branchPrefix` override if set. Tab-bar `+` keeps Herdr's built-in order.
- `naming/`: YAKE keyword slug with deterministic slugify fallback; failures log to `naming/last-error.log` only.
- Space rows always show the git branch (including `main`/`master` and worktrees). Open/draft PR/MR replaces the branch with `#N` / `!N`; click opens the Remote panel. Uncommitted changes show as `*` in the git tail (with ↑/↓).
- `mods/remote-status/`: light right-stack panel (CI counts, review decision, open in browser) via `gh` / `glab`. Missing tools are prompted, never installed.
- `mods/sheet-tabs-repos/`: cloned tab bar with a **Remote** button next to Files/Changes. Space-row PR/MR badges still open the same panel.
- `mods/changes-repos/`: cloned Changes panel with **Local** / **Upstream** toggle. Local = not on current-branch upstream (uncommitted + unpushed). Upstream = on `@{upstream}` but not on primary (`primary...@{upstream}`). Commit UI only in Local.
- `mods/term-links/`: Cmd-click file links in terminals. Code and text (including Markdown) open in Cursor at the line; images open in Preview. Remote terminals pass through. Terminal right-click menu is unchanged.
