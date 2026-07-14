const redirectBase = "https://local.invalid";

export function safeInternalRedirectPath(value?: string | null, allowedRoots: readonly string[] = []) {
  const raw = value?.trim();
  if (!raw || raw.length > 500 || /[\u0000-\u001f\u007f\\]/.test(raw)) return "";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "";

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return "";
  }
  if (!decoded.startsWith("/") || decoded.startsWith("//") || /[\u0000-\u001f\u007f\\]/.test(decoded)) return "";

  const url = new URL(raw, redirectBase);
  if (url.origin !== redirectBase || url.username || url.password) return "";
  const result = `${url.pathname}${url.search}`;
  if (url.pathname === "/giris" || url.pathname.startsWith("/giris/")) return "";
  if (allowedRoots.length && !allowedRoots.some((root) => isPathWithin(result, root))) return "";
  return result;
}

export function isPathWithin(path: string, root: string) {
  return path === root || path.startsWith(`${root}/`) || path.startsWith(`${root}?`);
}

export function safeClientActionPath(value?: string | null) {
  const safe = safeInternalRedirectPath(value);
  if (!safe || isPathWithin(safe, "/admin") || isPathWithin(safe, "/giris")) return "/panel/bildirimlerim";
  return safe;
}
