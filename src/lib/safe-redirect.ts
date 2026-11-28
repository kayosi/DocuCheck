const BASE = "http://internal.invalid";

/**
 * Accepts only same-site relative paths for post-sign-in redirects, so a crafted
 * link cannot send a signed-in user to another website.
 */
export function safeRedirectPath(candidate: unknown): string | null {
  if (typeof candidate !== "string" || candidate.length > 500) return null;
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(candidate)) return null;
  try {
    const url = new URL(candidate, BASE);
    if (url.origin !== BASE || url.pathname.startsWith("//")) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}
