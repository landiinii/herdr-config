import { exec } from "herdr";

const IMAGES = /\.(png|jpe?g|gif|webp|svg|heic|bmp|ico)$/i;
const CURSOR_APP = "/Applications/Cursor.app/Contents/Resources/app/bin/cursor";

async function cursorBin(on) {
  try {
    const found = await exec("sh", ["-c", "command -v cursor || true"], { on });
    const path = (found.stdout ?? "").trim();
    if (found.code === 0 && path) return path;
  } catch {}
  return CURSOR_APP;
}

export async function handleLink({ link, source }) {
  if (link?.kind && link.kind !== "file") return "pass";
  const path = link?.path;
  if (!path || source?.machine) return "pass";
  const cwd = source?.cwd;
  if (IMAGES.test(path)) {
    const opened = await exec("open", ["-a", "Preview", path], { ...(cwd ? { cwd } : {}) });
    return opened.code === 0 ? "handled" : "pass";
  }
  const at = link.line
    ? `${path}:${link.line}${link.column ? `:${link.column}` : ""}`
    : path;
  const opened = await exec(await cursorBin(), ["-g", at], {
    ...(cwd ? { cwd } : {}),
    timeout: 20_000,
  });
  return opened.code === 0 ? "handled" : "pass";
}
