// Searchable repository picker dialog for adding or jumping to a repo space.
// Scans ~/repos (up to 3 levels deep, stopping inside any git repo), prevents
// duplicate spaces by jumping to an existing space for the same repo, and offers
// native folder browsing plus a plain ~ space fallback.

import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  home,
  panes,
  pickFolder,
  props,
  run,
  spaces,
  theme,
} from "herdr";
import { icon } from "./menus.js";
import { place } from "./spaces.js";

const SCAN_SCRIPT = `
scan() {
  dir="$1"; depth="$2"
  for p in "$dir"/*; do
    [ -d "$p" ] || continue
    name="\${p##*/}"
    case "$name" in
      .*|node_modules) continue ;;
    esac
    if [ -e "$p/.git" ]; then
      printf "%s\\0" "$p"
    elif [ "$depth" -lt 3 ]; then
      scan "$p" $((depth + 1))
    fi
  done
}
[ -d "$1" ] && scan "$1" 1
`;

const norm = (p) => (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

async function scanRepos(rootDir) {
  const r = await exec("sh", ["-c", SCAN_SCRIPT, "repo-scan", rootDir]);
  if (r.code !== 0) return [];
  const prefix = norm(rootDir) + "/";
  return r.stdout
    .split("\0")
    .filter(Boolean)
    .map((p) => {
      const full = norm(p);
      const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
      const parts = rel.split("/");
      return { path: full, rel, name: parts[parts.length - 1] };
    })
    .sort((a, b) => a.rel.localeCompare(b.rel, undefined, { sensitivity: "base" }));
}

async function resolveTopLevel(cwd) {
  if (!cwd) return null;
  try {
    const [top, common] = await Promise.all([
      exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd }),
      exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd }),
    ]);
    if (top.code !== 0 || common.code !== 0) return null;
    const t = norm(top.stdout.trim());
    const c = norm(common.stdout.trim());
    return { top: t, common: c, linked: c !== `${t}/.git` };
  } catch {
    return null;
  }
}

export class RepoPicker {
  constructor(_options, cx) {
    this.userHome = norm(home());
    this.reposRoot = `${this.userHome}/repos`;
    this.text = "";
    this.at = 0;
    this.loading = true;
    this.error = "";
    this.repos = [];
    // Map<normalizedRepoTopPath, spaceId> for open local spaces (main checkouts)
    this.openByTop = new Map();
    // Map<normalizedCwd, spaceId> fallback for non-git spaces
    this.openByCwd = new Map();
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ value: "", placeholder: "Search repos in ~/repos…" });
    this.input.on("change", (_e, cx) => {
      this.text = this.input.value();
      this.at = 0;
      this.error = "";
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.activate(this.filtered()[this.at], cx));
    this.inputFocused = true;
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.input.focus();

    if (checking()) {
      this.loading = false;
      return;
    }

    cx.spawn(async (cx) => {
      try {
        const sp = spaces().filter((s) => !s.machine);
        const ps = panes();
        const [repos, resolved] = await Promise.all([
          scanRepos(this.reposRoot),
          Promise.all(
            sp.map(async (s) => {
              const cwd = norm(place(s, ps));
              const git = await resolveTopLevel(cwd);
              return { id: s.id, cwd, git };
            }),
          ),
        ]);
        this.repos = repos;
        this.openByTop = new Map();
        this.openByCwd = new Map();
        for (const item of resolved) {
          if (item.cwd && !this.openByCwd.has(item.cwd)) this.openByCwd.set(item.cwd, item.id);
          if (item.git && !item.git.linked && !this.openByTop.has(item.git.top)) {
            this.openByTop.set(item.git.top, item.id);
          }
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
      cx.timer.after(50, () => this.input.focus());
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  filtered() {
    const q = this.text.trim().toLowerCase();
    if (!q) return this.repos;
    const terms = q.split(/\s+/).filter(Boolean);
    return this.repos.filter((r) => {
      const hay = r.rel.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }

  activate(repo) {
    if (!repo) return;
    const existingId = this.openByTop.get(repo.path) ?? this.openByCwd.get(repo.path);
    this.close();
    if (existingId && spaces().some((s) => s.id === existingId)) {
      run("space.select", { id: existingId });
    } else {
      run("space.new", { folder: repo.path, machine: "" });
    }
  }

  browse(cx) {
    cx.spawn(async (cx) => {
      try {
        const picked = await pickFolder({ prompt: "Open repository" });
        if (!picked) {
          this.input.focus();
          return;
        }
        const folder = norm(picked);
        const git = await resolveTopLevel(folder);
        const target = git && !git.linked ? git.top : folder;
        const existingId = (git && !git.linked ? this.openByTop.get(git.top) : null) ?? this.openByCwd.get(folder);
        this.close();
        if (existingId && spaces().some((s) => s.id === existingId)) {
          run("space.select", { id: existingId });
        } else {
          run("space.new", { folder: target, machine: "" });
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
        cx.notify();
      }
    });
  }

  plainSpace() {
    this.close();
    run("space.new", { folder: this.userHome, machine: "" });
  }

  onKey(e, cx) {
    if (e.key === "escape") {
      this.close();
      cx.stop_propagation();
      return;
    }
    const items = this.filtered();
    const n = items.length;
    if (e.key === "down" && n) {
      this.at = (this.at + 1) % n;
      this.scroll.scroll_to_item(this.at);
      cx.stop_propagation();
      cx.notify();
    } else if (e.key === "up" && n) {
      this.at = (this.at + n - 1) % n;
      this.scroll.scroll_to_item(this.at);
      cx.stop_propagation();
      cx.notify();
    } else if (e.key === "enter" && !this.inputFocused && n) {
      this.activate(items[this.at], cx);
      cx.stop_propagation();
    }
  }

  render(t) {
    const items = this.filtered();
    if (this.at >= items.length) this.at = Math.max(0, items.length - 1);
    const total = this.repos.length;
    const countLabel = this.loading
      ? "Scanning…"
      : items.length === total
        ? `${total} ${total === 1 ? "repo" : "repos"}`
        : `${items.length}/${total}`;

    return v_flex()
      .id("repo-picker")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .size_full()
      .p(14)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().font_semibold().text_color(t.foreground).child("Open repository"))
          .child(div().text_size(11).text_color(t.dim).child(countLabel)),
      )
      .child(
        Input.new(this.input)
          .h(32)
          .px(10)
          .items_center()
          .rounded(6)
          .border(1)
          .border_color(this.inputFocused ? t.accent : t.input)
          .bg(t.background)
          .text_color(t.foreground),
      )
      .when(Boolean(this.error), (el) =>
        el.child(div().text_size(12).text_color(t.blocked).child(this.error)),
      )
      .child(
        v_flex()
          .id("repo-picker-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(this.loading, (el) =>
            el.child(div().p(10).text_size(12).text_color(t.dim).child("Scanning ~/repos…")),
          )
          .when(!this.loading && items.length === 0, (el) =>
            el.child(
              div()
                .p(10)
                .text_size(12)
                .text_color(t.dim)
                .child(total === 0 ? "No Git repositories found in ~/repos." : "No matching repositories."),
            ),
          )
          .when(!this.loading && items.length > 0, (el) =>
            el.children(
              items.map((repo, i) => {
                const selected = i === this.at;
                const isOpen = this.openByTop.has(repo.path) || this.openByCwd.has(repo.path);
                const nested = repo.rel.includes("/");
                const parent = nested ? repo.rel.slice(0, repo.rel.lastIndexOf("/")) : "";
                return h_flex()
                  .id(`repo-item-${i}`)
                  .h(34)
                  .flex_none()
                  .px(10)
                  .gap(8)
                  .items_center()
                  .rounded(7)
                  .cursor_pointer()
                  .when(selected, (r) => r.bg(t.selected))
                  .when(!selected, (r) => r.hover((s) => s.bg(t.hover)))
                  .on_click(() => this.activate(repo))
                  .child(icon("folder", 14).text_color(isOpen ? t.accent : t.dim))
                  .child(
                    h_flex()
                      .flex_1()
                      .min_w(0)
                      .gap(6)
                      .items_center()
                      .child(div().truncate().text_color(t.foreground).child(repo.name))
                      .when(nested, (r) =>
                        r.child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(parent)),
                      ),
                  )
                  .when(isOpen, (r) =>
                    r.child(div().flex_none().text_size(11).text_color(t.accent).child("open")),
                  );
              }),
            ),
          ),
      )
      .child(
        h_flex()
          .pt(8)
          .border_t(1)
          .border_color(t.border)
          .items_center()
          .justify_between()
          .gap(8)
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(
                h_flex()
                  .id("repo-picker-browse")
                  .h(26)
                  .px(8)
                  .gap(5)
                  .items_center()
                  .rounded(6)
                  .bg(t.raised)
                  .text_size(12)
                  .text_color(t.muted)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .cursor_pointer()
                  .on_click((_e, cx) => this.browse(cx))
                  .child(icon("folder-plus", 13))
                  .child("Browse folder…"),
              )
              .child(
                h_flex()
                  .id("repo-picker-plain")
                  .h(26)
                  .px(8)
                  .gap(5)
                  .items_center()
                  .rounded(6)
                  .bg(t.raised)
                  .text_size(12)
                  .text_color(t.muted)
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .cursor_pointer()
                  .on_click(() => this.plainSpace())
                  .child(icon("terminal", 13))
                  .child("Plain space"),
              ),
          )
          .child(div().text_size(11).text_color(t.dim).child("↑↓ · ↵ · esc")),
      );
  }
}
