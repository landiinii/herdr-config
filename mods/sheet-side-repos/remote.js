import { exec } from "herdr";

const tools = { gh: undefined, glab: undefined };

export function hostKind(url) {
  if (!url) return null;
  if (/github\.com[:/]/i.test(url) || /\.github\./i.test(url)) return "github";
  if (/gitlab\.com[:/]/i.test(url) || /gitlab\./i.test(url)) return "gitlab";
  return null;
}

export function prLabel(pr) {
  if (!pr) return null;
  return pr.host === "gitlab" ? `!${pr.number}` : `#${pr.number}`;
}

export function prActive(pr) {
  if (!pr) return false;
  if (pr.draft) return true;
  return pr.state === "OPEN" || pr.state === "opened";
}

export function prTone(t, pr) {
  if (!pr) return t.dim;
  if (pr.draft) return t.dim;
  if (pr.state === "MERGED" || pr.state === "merged") return t.accent;
  if (pr.state === "CLOSED" || pr.state === "closed") return t.ansi1;
  return t.ansi2;
}

async function hasTool(name, on) {
  if (tools[name] !== undefined && !on) return tools[name];
  const r = await exec("sh", ["-c", `command -v ${name}`], { on });
  const ok = r.code === 0 && Boolean(r.stdout.trim());
  if (!on) tools[name] = ok;
  return ok;
}

export async function remoteUrl(cwd, on) {
  const r = await exec("git", ["remote", "get-url", "origin"], { cwd, on });
  return r.code === 0 ? r.stdout.trim() : null;
}

export async function fetchPrLight(cwd, on) {
  const url = await remoteUrl(cwd, on);
  const host = hostKind(url);
  if (!host) return { pr: null, tool: null };

  if (host === "github") {
    if (!(await hasTool("gh", on))) return { pr: null, tool: "gh" };
    const r = await exec("gh", ["pr", "view", "--json", "number,state,isDraft,url"], { cwd, on });
    if (r.code !== 0) return { pr: null, tool: null };
    try {
      const j = JSON.parse(r.stdout);
      return {
        pr: {
          host,
          number: j.number,
          state: j.state,
          draft: Boolean(j.isDraft),
          url: j.url,
        },
        tool: null,
      };
    } catch {
      return { pr: null, tool: null };
    }
  }

  if (!(await hasTool("glab", on))) return { pr: null, tool: "glab" };
  const r = await exec("glab", ["mr", "view", "-F", "json"], { cwd, on });
  if (r.code !== 0) return { pr: null, tool: null };
  try {
    const j = JSON.parse(r.stdout);
    const state = String(j.state ?? "").toLowerCase();
    return {
      pr: {
        host,
        number: j.iid ?? j.id,
        state: state === "merged" ? "MERGED" : state === "closed" ? "CLOSED" : "OPEN",
        draft: Boolean(j.draft),
        url: j.web_url ?? j.url,
      },
      tool: null,
    };
  } catch {
    return { pr: null, tool: null };
  }
}
