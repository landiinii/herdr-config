// Worktree dialog: open existing linked worktrees, or create a new one from a
// prompt (YAKE slug → branch/folder) and start the preferred installed agent.

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, ScrollHandle } from "gpui-base";
import {
  appHome,
  checking,
  closeOverlay,
  exec,
  home,
  knownAgents,
  panes,
  props,
  readTextFile,
  run,
  spaces,
} from "herdr";
import { icon } from "./menus.js";
import { place } from "./spaces.js";

const PREFERENCE = ["antigravity", "cursor", "codex", "opencode", "gemini"];
const DEFAULT_PROMPT_FLAGS = { antigravity: ["-i"] };

const tilde = (path, userHome) => {
  const [p, h] = [path ?? "", userHome ?? ""].map((s) => s.replace(/\\/g, "/"));
  return h && p.startsWith(h) ? `~${p.slice(h.length)}` : path;
};

const slug = (branch) => {
  const normalized = branch.normalize("NFC");
  const name = normalized.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  if (name) return name;
  let hash = 2166136261;
  for (const char of normalized) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `branch-${(hash >>> 0).toString(16).padStart(8, "0")}`;
};

const ago = (s) => {
  const d = Date.now() / 1000 - s;
  return d < 3600
    ? `${Math.max(1, Math.round(d / 60))}m`
    : d < 86400
      ? `${Math.round(d / 3600)}h`
      : d < 86400 * 60
        ? `${Math.round(d / 86400)}d`
        : `${Math.round(d / 86400 / 30)}mo`;
};

async function worktreeRoot(userHome) {
  const raw = await readTextFile(`${appHome()}/settings.json`);
  const directory = (raw === null ? {} : JSON.parse(raw))?.worktrees?.directory ?? "~/.herdr/worktrees";
  if (typeof directory !== "string" || !directory.trim()) {
    throw new Error("worktrees.directory must be a non-empty path.");
  }
  let path = directory.replace(/\\/g, "/");
  if (path === "~" || path.startsWith("~/")) {
    path = userHome.replace(/\\/g, "/").replace(/\/$/, "") + path.slice(1);
  }
  if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) {
    throw new Error("worktrees.directory must be an absolute path or start with ~/.");
  }
  return path.replace(/\/+$/, "");
}

async function agentsConfig() {
  try {
    const raw = await readTextFile(`${appHome()}/agents.json`);
    return raw === null ? {} : JSON.parse(raw) ?? {};
  } catch {
    return {};
  }
}

function preferenceOrder(config) {
  const order = config?.preferenceOrder;
  if (Array.isArray(order) && order.every((k) => typeof k === "string")) return order;
  return PREFERENCE;
}

function promptFlagsFor(config, key) {
  const map = config?.promptFlags && typeof config.promptFlags === "object"
    ? config.promptFlags
    : DEFAULT_PROMPT_FLAGS;
  const flags = map?.[key];
  return Array.isArray(flags) ? flags : null;
}

function withBranchPrefix(branch, prefix) {
  if (!prefix || !branch) return branch;
  return branch.startsWith(prefix) ? branch : `${prefix}${branch.replace(/^\/+/, "")}`;
}

function usernameFromEmail(email) {
  const value = (email ?? "").trim();
  const plus = value.match(/^[^@+]+\+([^@]+)@users\.noreply\.github\.com$/i);
  if (plus) return plus[1];
  const noreply = value.match(/^([^@]+)@users\.noreply\.github\.com$/i);
  if (noreply && !/^\d+$/.test(noreply[1])) return noreply[1];
  return null;
}

async function resolveBranchPrefix(config, repo, on) {
  const override = config?.branchPrefix;
  if (typeof override === "string") {
    if (!override) return "";
    return override.endsWith("/") ? override : `${override}/`;
  }
  const cwd = repo?.main ?? repo?.top;
  const read = async (key) => {
    const r = await git(cwd, ["config", "--get", key], on);
    return r.ok ? r.out.trim() : "";
  };
  let user = (await read("github.user")) || (await read("gitlab.user"));
  if (!user) user = usernameFromEmail(await read("user.email")) ?? "";
  if (!user) {
    try {
      const r = await exec("gh", ["api", "user", "--jq", ".login"], { on, timeout: 3_000, ...(cwd ? { cwd } : {}) });
      if (r.code === 0) user = (r.stdout ?? "").trim();
    } catch {}
  }
  user = user.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "");
  return user ? `${user}/` : "";
}

function launchArgs(agent, prompt, config) {
  if (!agent?.run) return {};
  if (!prompt) return { argv: agent.run };
  const flags = promptFlagsFor(config, agent.key);
  if (flags) return { argv: [...agent.run, ...flags, prompt] };
  return { argv: agent.run, task: prompt };
}

async function nameSlug(prompt, on) {
  const script = `${appHome()}/naming/name-slug.sh`;
  try {
    const r = await exec(script, [prompt], { on, timeout: 5_000 });
    const out = (r.stdout ?? "").trim().split("\n").find(Boolean);
    if (r.code === 0 && out) return slug(out);
  } catch {}
  return slug(prompt);
}

async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? r.stdout ?? "").trim() };
}

async function repoOf(folder, on) {
  const [top, common] = await Promise.all([
    git(folder, ["rev-parse", "--path-format=absolute", "--show-toplevel"], on),
    git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on),
  ]);
  if (!top.ok) {
    if (/^fatal: not a git repository\b/i.test(top.err)) return null;
    throw new Error(top.err || "git rev-parse --show-toplevel failed.");
  }
  if (!common.ok) throw new Error(common.err || "git rev-parse --git-common-dir failed.");
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  const parts = main.split("/");
  const name = parts.at(-1) === ".bare" ? parts.at(-2) : parts.at(-1);
  return { top: top.out, main, name, linked: main !== top.out };
}

async function listCheckouts(repo, on) {
  const [list, refs] = await Promise.all([
    git(repo.main, ["worktree", "list", "--porcelain"], on),
    git(repo.main, ["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"], on),
  ]);
  if (!list.ok) throw new Error(list.err || "git worktree list failed.");
  const when = new Map(refs.out.split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const block of list.out.split(/\n\n+/)) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (!path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    out.push({ path, branch, main: out.length === 0, at: branch ? (when.get(branch) ?? 0) : 0 });
  }
  return out.sort((a, b) => b.main - a.main || b.at - a.at);
}

function spaceOf(path, all, on, spaceList, paneList) {
  const inside = (p, dir) => p === dir || p.startsWith(dir + "/");
  return spaceList.find((s) => (s.machine ?? null) === (on ?? null) && (() => {
    const at = place(s, paneList)?.replace(/\\/g, "/");
    if (!at || !inside(at, path)) return false;
    return !all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  })());
}

function agentIcon(agent, size, t) {
  if (!agent?.icon) return icon("plus", size);
  return agent.tint
    ? svg(agent.icon).size(size).flex_none().text_color(t.foreground)
    : image(agent.icon).size(size).flex_none();
}

export class WorktreePicker {
  constructor(options, cx) {
    this.spaceId = options.space;
    const sp = this.space();
    this.on = sp?.machine ?? null;
    this.userHome = this.on ? null : home();
    this.filter = "";
    this.prompt = "";
    this.project = "";
    this.branch = "";
    this.at = 0;
    this.busy = false;
    this.error = "";
    this.repo = undefined;
    this.root = null;
    this.allCheckouts = [];
    this.worktrees = [];
    this.agents = [];
    this.agentKey = null;
    this.config = {};
    this.scroll = ScrollHandle.new();

    this.promptInput = TextareaState.new({
      value: "",
      placeholder: "What should the agent work on?",
      rows: 3,
    });
    this.promptInput.set_auto_grow?.(3, 6);
    this.promptInput.on("change", (_e, cx) => {
      this.prompt = this.promptInput.value();
      this.error = "";
      cx.notify();
    });

    this.projectInput = InputState.new({ value: "", placeholder: "Project name (optional)" });
    this.projectInput.on("change", (_e, cx) => {
      this.project = this.projectInput.value();
      cx.notify();
    });

    this.branchInput = InputState.new({ value: "", placeholder: "Branch (optional)" });
    this.branchInput.on("change", (_e, cx) => {
      this.branch = this.branchInput.value();
      cx.notify();
    });

    this.filterInput = InputState.new({ value: "", placeholder: "Filter existing worktrees…" });
    this.filterInput.on("change", (_e, cx) => {
      this.filter = this.filterInput.value();
      this.at = 0;
      cx.notify();
    });
    this.filterInput.on("submit", (_e, cx) => {
      const rows = this.rows();
      if (rows[this.at]) this.activate(rows[this.at], cx);
    });

    this.inputFocused = "prompt";
    this.promptInput.on("focus", (_e, cx) => { this.inputFocused = "prompt"; cx.notify(); });
    this.promptInput.on("blur", (_e, cx) => { if (this.inputFocused === "prompt") this.inputFocused = null; cx.notify(); });
    this.projectInput.on("focus", (_e, cx) => { this.inputFocused = "project"; cx.notify(); });
    this.projectInput.on("blur", (_e, cx) => { if (this.inputFocused === "project") this.inputFocused = null; cx.notify(); });
    this.branchInput.on("focus", (_e, cx) => { this.inputFocused = "branch"; cx.notify(); });
    this.branchInput.on("blur", (_e, cx) => { if (this.inputFocused === "branch") this.inputFocused = null; cx.notify(); });
    this.filterInput.on("focus", (_e, cx) => { this.inputFocused = "filter"; cx.notify(); });
    this.filterInput.on("blur", (_e, cx) => { if (this.inputFocused === "filter") this.inputFocused = null; cx.notify(); });

    this.handle = cx.focus_handle();
    this.handle.focus();
    this.promptInput.focus();

    if (checking()) {
      this.repo = null;
      return;
    }

    cx.spawn(async (cx) => {
      try {
        if (this.on) {
          let result;
          try { result = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: this.on }); } catch {}
          if (!result || result.code !== 0 || !result.stdout.trim()) {
            result = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: this.on });
          }
          if (result.code !== 0 || !result.stdout.trim()) throw new Error("Could not find the remote home folder.");
          this.userHome = result.stdout.trim().replace(/\\/g, "/");
        }
        this.root = await worktreeRoot(this.userHome);
        const s = this.space();
        const folder = (s && place(s, panes())) || this.userHome;
        const repo = await repoOf(folder, this.on);
        if (repo) {
          this.allCheckouts = await listCheckouts(repo, this.on);
          this.worktrees = this.allCheckouts.filter((c) => !c.main);
        }
        this.repo = repo;

        this.config = await agentsConfig();
        const order = preferenceOrder(this.config);
        const agents = await knownAgents({ on: this.on });
        const installed = agents.filter((a) => a.installed);
        const preferred = order
          .map((key) => installed.find((a) => a.key === key))
          .filter(Boolean);
        const rest = installed.filter((a) => !order.includes(a.key));
        this.agents = [...preferred, ...rest];
        this.agentKey = this.agents[0]?.key ?? null;
      } catch (e) {
        this.repo = null;
        this.error = String(e?.message ?? e);
      }
      cx.notify();
      cx.timer.after(50, () => this.promptInput.focus());
    });
  }

  space() {
    return spaces().find((s) => s.id === this.spaceId);
  }

  close() {
    closeOverlay(props().overlay);
  }

  selectedAgent() {
    return this.agents.find((a) => a.key === this.agentKey) ?? null;
  }

  rows() {
    if (!this.repo) return [];
    const q = this.filter.trim().toLowerCase();
    return this.worktrees
      .filter((c) => !q || `${c.branch ?? ""} ${c.path}`.toLowerCase().includes(q))
      .map((checkout) => ({ kind: "open", checkout }));
  }

  canCreate() {
    return Boolean(this.prompt.trim() || this.project.trim() || this.branch.trim());
  }

  activate(item, cx) {
    if (!item || this.busy || !this.repo) return;
    if (item.kind === "open") {
      const c = item.checkout;
      const existing = spaceOf(c.path, this.allCheckouts, this.on, spaces(), panes());
      this.close();
      if (existing) run("space.select", { id: existing.id });
      else run("space.new", { folder: c.path, machine: this.on ?? "" });
    }
  }

  create(cx) {
    if (this.busy || !this.repo || !this.canCreate()) return;
    cx.spawn(async (cx) => {
      this.busy = true;
      this.error = "";
      cx.notify();
      try {
        const prompt = this.prompt.trim();
        let project = this.project.trim();
        let branch = this.branch.trim();
        if (!project || !branch) {
          const derived = prompt ? await nameSlug(prompt, this.on) : slug(project || branch || "work");
          if (!project) project = derived;
          if (!branch) branch = derived;
        }
        project = slug(project);
        branch = withBranchPrefix(branch.trim(), await resolveBranchPrefix(this.config, this.repo, this.on));
        if (!project || !branch) throw new Error("Could not derive a project or branch name.");

        const path = `${this.root}/${this.repo.name}/${project}`;
        const exists = (await git(this.repo.main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], this.on)).ok;
        const add = exists
          ? ["worktree", "add", path, branch]
          : ["worktree", "add", "-b", branch, path, "HEAD"];
        const r = await git(this.repo.top, add, this.on, 600_000);
        if (!r.ok) {
          this.error = r.err || "git worktree add failed.";
        } else {
          const agent = this.selectedAgent();
          this.close();
          run("space.new", {
            folder: path,
            machine: this.on ?? "",
            ...launchArgs(agent, prompt, this.config),
          });
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  onKey(e, cx) {
    if (e.key === "escape") {
      this.close();
      cx.stop_propagation();
      return;
    }
    if ((e.modifiers?.platform || e.modifiers?.control) && e.key === "enter") {
      this.create(cx);
      cx.stop_propagation();
      return;
    }
    const items = this.rows();
    const n = items.length;
    if (this.inputFocused === "filter" || this.inputFocused == null) {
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
      } else if (e.key === "enter" && this.inputFocused !== "prompt" && n) {
        this.activate(items[this.at], cx);
        cx.stop_propagation();
      }
    }
  }

  render(t) {
    const r = this.repo;
    const items = this.rows();
    if (this.at >= items.length) this.at = Math.max(0, items.length - 1);
    const spaceList = spaces();
    const paneList = panes();
    const wtCount = this.worktrees.length;
    const countLabel =
      r === undefined
        ? "Loading…"
        : r
          ? `${wtCount} ${wtCount === 1 ? "worktree" : "worktrees"}`
          : "";
    const dest =
      r && this.root
        ? tilde(
            `${this.root}/${r.name}/${slug(this.project.trim() || this.branch.trim() || "…")}`,
            this.userHome,
          )
        : "";

    return v_flex()
      .id("worktree-picker")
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
          .child(div().font_semibold().text_color(t.foreground).child(`Worktrees${r ? ` · ${r.name}` : ""}`))
          .child(div().text_size(11).text_color(t.dim).child(countLabel)),
      )
      .when(r !== null, (el) =>
        el
          .child(
            v_flex()
              .gap(6)
              .child(div().text_size(11).font_medium().text_color(t.dim).child("New from prompt"))
              .child(
                Textarea.new(this.promptInput)
                  .min_h(64)
                  .px(10)
                  .py(8)
                  .rounded(6)
                  .border(1)
                  .border_color(this.inputFocused === "prompt" ? t.accent : t.input)
                  .bg(t.background)
                  .text_color(t.foreground),
              )
              .child(
                h_flex()
                  .gap(8)
                  .child(
                    Input.new(this.projectInput)
                      .h(30)
                      .flex_1()
                      .px(10)
                      .items_center()
                      .rounded(6)
                      .border(1)
                      .border_color(this.inputFocused === "project" ? t.accent : t.input)
                      .bg(t.background)
                      .text_color(t.foreground),
                  )
                  .child(
                    Input.new(this.branchInput)
                      .h(30)
                      .flex_1()
                      .px(10)
                      .items_center()
                      .rounded(6)
                      .border(1)
                      .border_color(this.inputFocused === "branch" ? t.accent : t.input)
                      .bg(t.background)
                      .text_color(t.foreground),
                  ),
              )
              .when(this.agents.length > 0, (box) =>
                box.child(
                  h_flex()
                    .gap(6)
                    .flex_wrap()
                    .children(
                      this.agents.map((agent) => {
                        const selected = agent.key === this.agentKey;
                        return h_flex()
                          .id(`wt-agent-${agent.key}`)
                          .h(28)
                          .px(8)
                          .gap(6)
                          .items_center()
                          .rounded(6)
                          .border(1)
                          .border_color(selected ? t.accent : t.border)
                          .bg(selected ? t.selected : t.background)
                          .cursor_pointer()
                          .on_click((_e, cx) => {
                            this.agentKey = agent.key;
                            cx.notify();
                          })
                          .child(agentIcon(agent, 13, t))
                          .child(div().text_size(12).text_color(t.foreground).child(agent.name));
                      }),
                    ),
                ),
              )
              .child(
                h_flex()
                  .gap(8)
                  .items_center()
                  .child(
                    h_flex()
                      .id("wt-create")
                      .h(30)
                      .px(12)
                      .items_center()
                      .rounded(6)
                      .bg(this.canCreate() && !this.busy ? t.accent : t.hover)
                      .text_color(this.canCreate() && !this.busy ? t.background : t.dim)
                      .cursor_pointer()
                      .when(this.canCreate() && !this.busy, (btn) =>
                        btn.on_click((_e, cx) => this.create(cx)),
                      )
                      .child(this.busy ? "Creating…" : "Create worktree"),
                  )
                  .when(Boolean(dest), (row) =>
                    row.child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(dest)),
                  ),
              ),
          )
          .child(
            Input.new(this.filterInput)
              .h(30)
              .px(10)
              .items_center()
              .rounded(6)
              .border(1)
              .border_color(this.inputFocused === "filter" ? t.accent : t.input)
              .bg(t.background)
              .text_color(t.foreground),
          ),
      )
      .when(Boolean(this.error), (el) =>
        el.child(div().text_size(12).text_color(t.blocked).child(this.error)),
      )
      .when(r === null && !this.error, (el) =>
        el.child(div().text_color(t.muted).child("This space is not in a Git repository.")),
      )
      .when(r !== null, (el) =>
        el.child(
          v_flex()
            .id("wt-picker-list")
            .flex_1()
            .min_h(0)
            .overflow_y_scrollbar()
            .mode("hover")
            .track_scroll(this.scroll)
            .when(r === undefined, (list) =>
              list.child(div().p(10).text_size(12).text_color(t.dim).child("Loading worktrees…")),
            )
            .when(Boolean(r) && items.length === 0, (list) =>
              list.child(
                div()
                  .p(10)
                  .text_size(12)
                  .text_color(t.dim)
                  .child(
                    wtCount === 0
                      ? "No linked worktrees yet. Enter a prompt above to create one."
                      : "No matching worktrees.",
                  ),
              ),
            )
            .when(Boolean(r) && items.length > 0, (list) =>
              list.children(
                items.map((item, i) => {
                  const selected = i === this.at;
                  const c = item.checkout;
                  const openSpace = spaceOf(c.path, this.allCheckouts, this.on, spaceList, paneList);
                  return v_flex()
                    .id(`wt-item-${i}`)
                    .flex_none()
                    .h(44)
                    .px(10)
                    .justify_center()
                    .rounded(7)
                    .cursor_pointer()
                    .when(selected, (row) => row.bg(t.selected))
                    .when(!selected, (row) => row.hover((s) => s.bg(t.hover)))
                    .on_click((_e, cx) => this.activate(item, cx))
                    .child(
                      h_flex()
                        .gap(7)
                        .items_center()
                        .child(icon("git-branch", 13).text_color(openSpace ? t.accent : t.dim))
                        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(c.branch ?? "detached"))
                        .when(Boolean(openSpace), (row) =>
                          row.child(div().flex_none().text_size(11).text_color(t.accent).child("open")),
                        )
                        .when(!openSpace && c.at > 0, (row) =>
                          row.child(div().flex_none().text_size(11).text_color(t.dim).child(ago(c.at))),
                        ),
                    )
                    .child(
                      div()
                        .pl(20)
                        .truncate()
                        .text_size(11.5)
                        .text_color(t.dim)
                        .child(tilde(c.path, this.userHome)),
                    );
                }),
              ),
            ),
        ),
      )
      .child(
        h_flex()
          .pt(6)
          .border_t(1)
          .border_color(t.border)
          .justify_end()
          .items_center()
          .gap(6)
          .text_size(11)
          .text_color(t.dim)
          .when(this.busy, (el) => el.child(div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
          .child(this.busy ? "Creating worktree…" : "⌘↵ create · ↑↓ open existing · esc close"),
      );
  }
}
