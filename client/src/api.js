
export const API_URL = (import.meta.env?.VITE_API_URL || "").replace(/\/$/, "");

export async function apiRequest(path, { token, ...opts } = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(opts.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_URL}${path}`, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.detail || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function ballLabel(b) {
  if (b.isWicket) return "W";
  if (b.extraType === "wide") return b.extras > 1 ? `${b.extras}Wd` : "Wd";
  if (b.extraType === "noball") {
    const t = (b.runsBatter || 0) + (b.extras || 1);
    return t > 1 ? `${t}Nb` : "Nb";
  }
  return String((b.runsBatter || 0) + (b.extras || 0));
}

export function ballBadgeClass(b) {
  if (b.isWicket) return "ball-badge b-w";
  if (b.extraType) return "ball-badge b-x";
  if (b.runsBatter === 6) return "ball-badge b-6";
  if (b.runsBatter === 4) return "ball-badge b-4";
  return "ball-badge";
}
