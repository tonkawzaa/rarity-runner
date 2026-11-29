/** Convert average speed (m/s) to a "M'SS\"" per-km pace string. */
export function formatPace(avgSpeed: number): string {
  if (avgSpeed <= 0) return "--";
  const paceDecimal = 1000 / avgSpeed / 60;
  const paceMin = Math.floor(paceDecimal);
  const paceSec = Math.round((paceDecimal - paceMin) * 60);
  return `${paceMin}'${paceSec.toString().padStart(2, "0")}"`;
}

/**
 * Normalize a Google profile photo URL to a fixed size (`=s96-c`).
 * lh3.googleusercontent.com URLs without a size param can start returning 400.
 * Replaces any existing `=...` param on the last path segment (e.g. `=s96-c`, `=s100`, `=s96-c-k-no`).
 * Non-Google URLs and legacy file-style URLs (`.../photo.jpg?sz=50`) are returned unchanged.
 */
export function normalizeGoogleImageUrl(url: string | null | undefined, size = 96): string | null {
  if (!url) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname !== "lh3.googleusercontent.com" || parsed.search) return url;

  const segments = parsed.pathname.split("/");
  const last = segments.pop() ?? "";
  const id = last.split("=")[0];
  if (!id || id.includes(".")) return url;

  parsed.pathname = [...segments, `${id}=s${size}-c`].join("/");
  return parsed.toString();
}
