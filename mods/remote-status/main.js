import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Scrollbar } from "gpui-base";
import { checking, exec, panes, props, run, spaces, theme, window } from "herdr";

function hostKind(url) {
  if (!url) return null;
  if (/github\.com[:/]/i.test(url) || /\.github\./i.test(url)) return "github";
  if (/gitlab\.com[:/]/i.test(url) || /gitlab\./i.test(url)) return "gitlab";
  return null;
}

function place(space, ps) {
  const tabs = new Set((space?.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space?.folder;
}

function rollupCounts(checks) {
  const counts = { passing: 0, failing: 0, pending: 0, skipped: 0, unknown: 0 };
  if (!Array.isArray(checks)) return counts;
  for (const item of checks) {
    const status = String(item.status ?? "").toUpperCase();
    const conclusion = String(item.conclusion ?? item.state ?? "").toUpperCase();
    if (status && status !== "COMPLETED" && status !== "SUCCESS") {
      if (status === "QUEUED" || status === "IN_PROGRESS" || status === "PENDING" || status === "EXPECTED" || status === "REQUESTED" || status === "WAITING") {
        counts.pending += 1;
        continue;
      }
    }
    if (["SUCCESS", "SUCCESSFUL", "PASSED"].includes(conclusion)) counts.passing += 1;
    else if (["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "CANCELLED", "STALE", "FAILED"].includes(conclusion)) counts.failing += 1;
    else if (["SKIPPED", "NEUTRAL"].includes(conclusion)) counts.skipped += 1;
    else if (["PENDING", "EXPECTED"].includes(conclusion)) counts.pending += 1;
    else counts.unknown += 1;
  }
  return counts;
}

function ciTone(t, counts) {
  if (counts.failing > 0) return t.ansi1;
  if (counts.pending > 0) return t.blocked;
  if (counts.passing > 0) return t.ansi2;
  return t.dim;
}

function ciLabel(counts) {
  const parts = [];
  if (counts.failing) parts.push(`${counts.failing} failing`);
  if (counts.passing) parts.push(`${counts.passing} passing`);
  if (counts.pending) parts.push(`${counts.pending} pending`);
  if (counts.skipped) parts.push(`${counts.skipped} skipped`);
  if (counts.unknown) parts.push(`${counts.unknown} unknown`);
  return parts.length ? parts.join(" · ") : "No CI checks";
}

function reviewLabel(decision) {
  if (!decision) return "No review decision";
  if (decision === "APPROVED") return "Approved";
  if (decision === "CHANGES_REQUESTED") return "Changes requested";
  if (decision === "REVIEW_REQUIRED") return "Review required";
  return decision;
}

function reviewTone(t, decision) {
  if (decision === "APPROVED") return t.ansi2;
  if (decision === "CHANGES_REQUESTED") return t.ansi1;
  if (decision === "REVIEW_REQUIRED") return t.blocked;
  return t.dim;
}

function stateLabel(pr) {
  if (!pr) return "";
  if (pr.draft) return "Draft";
  if (pr.state === "MERGED" || pr.state === "merged") return "Merged";
  if (pr.state === "CLOSED" || pr.state === "closed") return "Closed";
  return "Open";
}

function stateTone(t, pr) {
  if (!pr) return t.dim;
  if (pr.draft) return t.dim;
  if (pr.state === "MERGED" || pr.state === "merged") return t.accent;
  if (pr.state === "CLOSED" || pr.state === "closed") return t.ansi1;
  return t.ansi2;
}

async function hasTool(name, on) {
  const r = await exec("sh", ["-c", `command -v ${name}`], { on });
  return r.code === 0 && Boolean(r.stdout.trim());
}

export default class RemoteStatus extends View {
  init(_props, cx) {
    this.loading = false;
    this.error = null;
    this.missing = null;
    this.branch = null;
    this.host = null;
    this.pr = null;
    this.ci = { passing: 0, failing: 0, pending: 0, skipped: 0, unknown: 0 };
    this.review = null;
    this.root = null;
    this.on = null;
    this.key = null;
    this.gen = 0;
    if (checking()) return;
    cx.timer.every(30000, (cx) => {
      if (window()?.visible) this.refresh(cx, false);
    });
  }

  focusSpace() {
    return spaces().find((s) => s.active) ?? null;
  }

  contextKey(space, cwd) {
    return JSON.stringify([space?.id ?? null, space?.machine ?? null, cwd ?? null]);
  }

  refresh(cx, force = true) {
    const space = this.focusSpace();
    const cwd = place(space, panes());
    const key = this.contextKey(space, cwd);
    if (!force && key === this.key && this.loading) return;
    if (!force && key === this.key && this.pr && Date.now() - (this.fetchedAt ?? 0) < 15000) return;
    this.key = key;
    this.root = cwd;
    this.on = space?.machine ?? null;
    if (!space || !cwd) {
      this.branch = null;
      this.pr = null;
      this.error = space ? "No folder" : "No space";
      this.missing = null;
      this.loading = false;
      return;
    }
    const gen = ++this.gen;
    this.loading = true;
    this.error = null;
    this.pr = null;
    this.review = null;
    this.ci = rollupCounts([]);
    this.missing = null;
    this.branch = null;
    this.host = null;
    cx.spawn(async (cx) => {
      try {
        const branchRun = await exec("git", ["symbolic-ref", "-q", "--short", "HEAD"], { cwd, on: this.on });
        if (gen !== this.gen) return;
        this.branch = branchRun.code === 0 ? branchRun.stdout.trim() : "(detached)";

        const remote = await exec("git", ["remote", "get-url", "origin"], { cwd, on: this.on });
        if (gen !== this.gen) return;
        const host = hostKind(remote.code === 0 ? remote.stdout.trim() : null);
        this.host = host;
        if (!host) {
          this.pr = null;
          this.review = null;
          this.ci = rollupCounts([]);
          this.missing = null;
          this.error = "Remote is not GitHub or GitLab";
          return;
        }

        const tool = host === "github" ? "gh" : "glab";
        if (!(await hasTool(tool, this.on))) {
          if (gen !== this.gen) return;
          this.missing = tool;
          this.pr = null;
          this.review = null;
          this.ci = rollupCounts([]);
          this.error = null;
          return;
        }
        this.missing = null;

        if (host === "github") {
          const r = await exec("gh", ["pr", "view", "--json", "number,title,state,isDraft,url,reviewDecision,statusCheckRollup"], { cwd, on: this.on });
          if (gen !== this.gen) return;
          if (r.code !== 0) {
            this.pr = null;
            this.review = null;
            this.ci = rollupCounts([]);
            this.error = /no pull requests found/i.test(r.stderr + r.stdout) ? null : (r.stderr || r.stdout || "Couldn't load pull request").trim();
            return;
          }
          const j = JSON.parse(r.stdout);
          this.pr = {
            host,
            number: j.number,
            title: j.title,
            state: j.state,
            draft: Boolean(j.isDraft),
            url: j.url,
          };
          this.review = j.reviewDecision || null;
          this.ci = rollupCounts(j.statusCheckRollup);
        } else {
          const r = await exec("glab", ["mr", "view", "-F", "json"], { cwd, on: this.on });
          if (gen !== this.gen) return;
          if (r.code !== 0) {
            this.pr = null;
            this.review = null;
            this.ci = rollupCounts([]);
            this.error = (r.stderr || r.stdout || "Couldn't load merge request").trim();
            return;
          }
          const j = JSON.parse(r.stdout);
          const state = String(j.state ?? "").toLowerCase();
          this.pr = {
            host,
            number: j.iid ?? j.id,
            title: j.title,
            state: state === "merged" ? "MERGED" : state === "closed" ? "CLOSED" : "OPEN",
            draft: Boolean(j.draft),
            url: j.web_url ?? j.url,
          };
          this.review = j.detailed_merge_status === "not_approved" ? "REVIEW_REQUIRED"
            : (Array.isArray(j.approved_by) && j.approved_by.length > 0) ? "APPROVED"
            : null;
          const pipeline = j.head_pipeline ?? j.pipeline;
          if (pipeline?.status) {
            const st = String(pipeline.status).toLowerCase();
            this.ci = rollupCounts([{
              status: ["running", "pending", "created", "waiting_for_resource", "preparing"].includes(st) ? "IN_PROGRESS" : "COMPLETED",
              conclusion: st === "success" ? "SUCCESS" : st === "failed" || st === "canceled" ? "FAILURE" : st === "skipped" ? "SKIPPED" : "PENDING",
            }]);
          } else {
            this.ci = rollupCounts([]);
          }
        }
        this.fetchedAt = Date.now();
      } catch (e) {
        if (gen !== this.gen) return;
        this.error = String(e.message ?? e);
      } finally {
        if (gen === this.gen) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  openUrl(url, cx) {
    if (!url) return;
    cx.open_url(url);
  }

  row(t, label, value, color) {
    return h_flex().gap(8).items_start().flex_none()
      .child(div().w(72).flex_none().text_size(11).text_color(t.dim).child(label))
      .child(div().flex_1().min_w(0).text_size(12.5).text_color(color ?? t.foreground).child(value));
  }

  render(cx) {
    const bare = props()?.bare === true;
    const space = this.focusSpace();
    const key = this.contextKey(space, place(space, panes()));
    if (key !== this.key) this.refresh(cx, true);
    const t = theme();
    const number = this.pr ? (this.pr.host === "gitlab" ? `!${this.pr.number}` : `#${this.pr.number}`) : null;
    return v_flex().id("remote-status").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .when(!bare, (el) => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Remote"))
        .when(Boolean(number), (el) => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(stateTone(t, this.pr)).child(number)))
        .child(div().flex_1())
        .child(h_flex().id("remote-refresh").size(24).items_center().justify_center().rounded(6).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Refresh")
          .on_click((_e, cx) => this.refresh(cx, true))
          .child(svg("mods/remote-status/remote.svg").size(13).when(this.loading, (s) => s.spin(900))))
        .child(h_flex().id("remote-close").size(24).items_center().justify_center().rounded(6).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Close")
          .on_click(() => run("layout.hide", { id: "panel" }))
          .child(svg("mods/pane/close.svg").size(12))))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("remote-body").absolute().inset_0().overflow_y_scroll().p(12).gap(10)
          .child(this.row(t, "Space", space?.name ?? "—"))
          .child(this.row(t, "Branch", this.branch ?? "—"))
          .when(Boolean(this.missing), (el) => el.child(v_flex().gap(6).p(10).rounded(8).bg(t.raised)
            .child(div().text_size(12.5).child(`Install \`${this.missing}\` to load ${this.host === "gitlab" ? "merge requests" : "pull requests"}.`))
            .child(div().text_size(11).text_color(t.dim).child("Herdr will not install or authenticate it for you."))))
          .when(!this.missing && !this.pr && !this.loading, (el) => el.child(div().text_color(t.dim).child(this.error || "No open pull/merge request on this branch.")))
          .when(Boolean(this.pr), (el) => el.child(v_flex().gap(8)
            .child(h_flex().gap(8).items_center()
              .child(svg("mods/workspace-chrome/git-compare.svg").size(14).text_color(stateTone(t, this.pr)))
              .child(div().flex_1().min_w(0).font_medium().child(this.pr.title || number))
              .child(div().text_size(11).text_color(stateTone(t, this.pr)).child(stateLabel(this.pr))))
            .child(this.row(t, "Review", reviewLabel(this.review), reviewTone(t, this.review)))
            .child(this.row(t, "CI", ciLabel(this.ci), ciTone(t, this.ci)))
            .when(Boolean(this.pr.url), (row) => row.child(h_flex().id("remote-open").mt(4).h(30).px(10).gap(6).items_center().rounded(7)
              .bg(t.raised).hover((s) => s.bg(t.hover)).cursor_pointer()
              .on_click((_e, cx) => this.openUrl(this.pr.url, cx))
              .child(div().text_size(12.5).child(`Open ${this.pr.host === "gitlab" ? "MR" : "PR"} in browser`))))))
          .when(this.loading && !this.pr, (el) => el.child(div().text_color(t.dim).child("Loading remote status…")))
          .when(Boolean(this.error) && Boolean(this.pr), (el) => el.child(div().text_size(11).text_color(t.ansi1).child(this.error))))
        .child(Scrollbar.vertical("remote-body").absolute().inset_0()));
  }
}
