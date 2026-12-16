// Close a linked worktree space, with optional worktree + branch deletion.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  panes,
  props,
  run,
  spaces,
  terminals,
} from "herdr";
import { place } from "./spaces.js";

async function git(cwd, args, on, timeout) {
  const r = await exec("git", args, { cwd, on, ...(timeout === undefined ? {} : { timeout }) });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? r.stdout ?? "").trim() };
}

async function repoOf(folder, on) {
  const [top, common] = await Promise.all([
    git(folder, ["rev-parse", "--path-format=absolute", "--show-toplevel"], on),
    git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on),
  ]);
  if (!top.ok) throw new Error(top.err || "Not a git repository.");
  if (!common.ok) throw new Error(common.err || "git rev-parse --git-common-dir failed.");
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  return { top: top.out, main, linked: main !== top.out };
}

function check(t, id, label, on, disabled, set) {
  const box = h_flex()
    .size(16)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(4)
    .border(1)
    .border_color(on ? t.accent : t.border)
    .bg(on ? t.accent : t.background);
  const mark = on
    ? box.child(div().text_size(11).text_color(t.background).child("✓"))
    : box;
  let row = h_flex()
    .id(id)
    .gap(8)
    .items_center()
    .rounded(6)
    .px(8)
    .py(6)
    .child(mark)
    .child(div().flex_1().text_color(disabled ? t.dim : t.foreground).child(label));
  if (!disabled) {
    row = row.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => set(cx));
  } else {
    row = row.opacity(0.5);
  }
  return row;
}

export class CloseWorktree {
  constructor(options, cx) {
    this.spaceId = options.space;
    this.deleteWorktree = true;
    this.deleteBranch = true;
    this.busy = false;
    this.error = "";
    this.dirty = false;
    this.branch = null;
    this.repo = undefined;
    this.handle = cx.focus_handle();
    this.handle.focus();

    if (checking()) {
      this.repo = null;
      return;
    }

    cx.spawn(async (cx) => {
      try {
        const s = this.space();
        if (!s) throw new Error("Space not found.");
        this.on = s.machine ?? null;
        const folder = place(s, panes());
        if (!folder) throw new Error("No folder for this space.");
        const repo = await repoOf(folder, this.on);
        if (!repo.linked) throw new Error("Only linked worktrees can use this close dialog.");
        const head = await git(repo.top, ["branch", "--show-current"], this.on);
        this.branch = head.ok && head.out ? head.out : null;
        const status = await git(repo.top, ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"], this.on);
        this.dirty = status.ok && status.out !== "";
        this.repo = repo;
      } catch (e) {
        this.repo = null;
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  space() {
    return spaces().find((s) => s.id === this.spaceId);
  }

  close() {
    closeOverlay(props().overlay);
  }

  confirm(cx) {
    if (this.busy || !this.repo) return;
    cx.spawn(async (cx) => {
      this.busy = true;
      this.error = "";
      cx.notify();
      try {
        const s = this.space();
        const deleteWorktree = this.deleteWorktree || this.deleteBranch;
        const deleteBranch = this.deleteBranch;
        const branch = this.branch;
        const repo = this.repo;

        if (s?.id) {
          const tabs = new Set(s.tabs.map((tab) => tab.id));
          this.closingTerminals = new Set(
            panes().filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal),
          );
          run("space.close", { id: s.id, confirmed: true });
        }

        if (deleteWorktree || deleteBranch) {
          const deadline = Date.now() + 10_000;
          while (
            this.closingTerminals?.size
            && terminals().some((t) => t.state === "live" && this.closingTerminals.has(t.address))
          ) {
            if (Date.now() >= deadline) {
              this.error = "Terminals haven't stopped yet. Try again.";
              this.busy = false;
              cx.notify();
              return;
            }
            await cx.sleep(50);
          }
        }

        if (deleteWorktree) {
          const r = await git(
            repo.main,
            ["worktree", "remove", ...(this.dirty ? ["--force"] : []), repo.top],
            this.on,
            600_000,
          );
          if (!r.ok) {
            this.error = r.err || "git worktree remove failed.";
            this.busy = false;
            cx.notify();
            return;
          }
        }

        if (deleteBranch && branch) {
          const del = await git(repo.main, ["branch", "-D", branch], this.on);
          if (!del.ok) {
            this.error = del.err || `Failed to delete branch ${branch}.`;
            this.busy = false;
            cx.notify();
            return;
          }
        }

        this.close();
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.busy = false;
        cx.notify();
      }
    });
  }

  onKey(e, cx) {
    if (e.key === "escape") {
      this.close();
      cx.stop_propagation();
    } else if (e.key === "enter" && !this.busy) {
      this.confirm(cx);
      cx.stop_propagation();
    }
  }

  render(t) {
    const s = this.space();
    const name = s?.name ?? "worktree";
    const branch = this.branch;
    let body = v_flex()
      .id("close-worktree")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .size_full()
      .p(14)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .child(div().font_semibold().text_color(t.foreground).child(`Close ${name}?`))
      .child(div().text_size(12).text_color(t.dim).child("The space will close. Optionally clean up git too."));

    if (this.repo === undefined) {
      body = body.child(div().text_size(12).text_color(t.dim).child("Loading…"));
    } else if (this.repo) {
      const deleteBranch = this.deleteBranch;
      const deleteWorktree = this.deleteWorktree || deleteBranch;
      body = body
        .child(
          check(
            t,
            "cw-delete-wt",
            deleteBranch ? "Delete worktree checkout (required with branch)" : "Delete worktree checkout",
            deleteWorktree,
            deleteBranch,
            (cx) => {
              this.deleteWorktree = !this.deleteWorktree;
              cx.notify();
            },
          ),
        )
        .child(
          check(
            t,
            "cw-delete-branch",
            branch ? `Delete branch ${branch}` : "Delete branch (none checked out)",
            deleteBranch,
            !branch,
            (cx) => {
              this.deleteBranch = !this.deleteBranch;
              if (this.deleteBranch) this.deleteWorktree = true;
              cx.notify();
            },
          ),
        );
    }

    if (this.dirty && (this.deleteWorktree || this.deleteBranch)) {
      body = body.child(div().text_size(12).text_color(t.blocked).child("Uncommitted changes will be lost."));
    }
    if (this.error) {
      body = body.child(div().text_size(12).text_color(t.blocked).child(this.error));
    }

    const canConfirm = !this.busy && Boolean(this.repo);
    return body.child(
      h_flex()
        .pt(4)
        .gap(8)
        .justify_end()
        .child(
          h_flex()
            .id("cw-cancel")
            .h(30)
            .px(12)
            .items_center()
            .rounded(6)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click(() => this.close())
            .child("Cancel"),
        )
        .child(
          h_flex()
            .id("cw-confirm")
            .h(30)
            .px(12)
            .items_center()
            .rounded(6)
            .bg(canConfirm ? t.accent : t.hover)
            .text_color(canConfirm ? t.background : t.dim)
            .cursor_pointer()
            .when(canConfirm, (btn) => btn.on_click((_e, cx) => this.confirm(cx)))
            .child(this.busy ? "Closing…" : "Close"),
        ),
    );
  }
}
