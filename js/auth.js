export async function getAuthContext() {
  try {
    const response = await fetch("/.auth/me", { credentials: "same-origin", headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const context = await response.json();
    return context.clientPrincipal?.userId ? context.clientPrincipal : null;
  } catch {
    return null;
  }
}

export function getSafeReturnPath(search = window.location.search) {
  const allowedPaths = new Set([
    "/dashboard.html",
    "/create-journey.html",
    "/journey.html",
    "/index.html",
    "/our-story.html",
    "/for-families.html",
    "/how-it-works.html",
  ]);
  const candidate = new URLSearchParams(search).get("next") || "/dashboard.html";
  if (!candidate.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) return "/dashboard.html";
  try {
    const parsed = new URL(candidate, window.location.origin);
    return parsed.origin === window.location.origin && allowedPaths.has(parsed.pathname)
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : "/dashboard.html";
  } catch {
    return "/dashboard.html";
  }
}
