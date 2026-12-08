
function fromEnv(env) {
  const raw = String(env?.GITHUB_SHA ?? "").trim();
  if (/^[0-9a-f]{7,40}$/i.test(raw)) return raw.slice(0, 7).toLowerCase();
  return null;
}

function samePath(realpath, a, b) {
  try {
    return realpath(a) === realpath(b);
  } catch {
    return false;
  }
}

export function resolveBuildSha({ env = {}, root, exec, realpath } = {}) {
  try {
    const sha = fromEnv(env);
    if (sha) return sha;
    if (typeof exec !== "function" || typeof realpath !== "function" || !root) return "local";
    const toplevel = String(exec(["git", "-C", root, "rev-parse", "--show-toplevel"]) ?? "").trim();
    if (!toplevel || !samePath(realpath, toplevel, root)) return "local";
    const full = String(exec(["git", "-C", root, "rev-parse", "HEAD"]) ?? "").trim();
    if (/^[0-9a-f]{7,40}$/i.test(full)) return full.slice(0, 7).toLowerCase();
  } catch {
  }
  return "local";
}
