# Local Herdr setup notes

Personal Herdr customizations are tracked in `~/repos/herdr-config`.

- Edit custom layouts, mods, `keys.json`, `settings.json`, and this file inside `~/repos/herdr-config`.
- Run `~/repos/herdr-config/sync.sh` (or `./sync.sh push`) to copy changes into `~/.config/herdr-app` and validate mods with `herdr-app check`.
- If a change was made directly in `~/.config/herdr-app` (for example via Herdr's Settings UI), run `./sync.sh pull` to bring it back into the repo before committing.

## Current customizations
- Active custom layout: `layouts/repo-grouped.json` (cloned from `main`), pointing to `mods/sheet-side-repos/`.
- `mods/sheet-side-repos/repo-picker.js`: `+` next to Spaces opens a searchable dialog over `~/repos` (preventing duplicate repo spaces, with Browse folder and Plain space fallbacks).
- `mods/sheet-side-repos/worktree-picker.js`: Hovering a top-level Git repo space reveals a `git-branch` button that opens a unified dialog to filter/jump to existing worktrees (no duplicates) or create a new worktree by typing a branch name.
- Space rows always show the git branch (including `main`/`master` and worktrees). Open/draft PR/MR replaces the branch with `#N` / `!N`; click opens the Remote panel. Uncommitted changes show as `*` in the git tail (with ↑/↓).
- `mods/remote-status/`: light right-stack panel (CI counts, review decision, open in browser) via `gh` / `glab`. Missing tools are prompted, never installed.
- `mods/sheet-tabs-repos/`: cloned tab bar with a **Remote** button next to Files/Changes. Space-row PR/MR badges still open the same panel.
