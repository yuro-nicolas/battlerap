export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    // empty or non-JSON response
  }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  return data;
}

/** "A & B vs C & D" → [['A', 'B'], ['C', 'D']] */
export function parseSidesText(text) {
  return text
    .split(/\s+vs\.?\s+/i)
    .map((side) => side.split(/\s*&\s*/).map((n) => n.trim()).filter(Boolean))
    .filter((side) => side.length);
}

/** [['A', 'B'], ['C', 'D']] → "A & B vs C & D" */
export function sidesToText(sides) {
  return (sides || []).map((side) => side.map((p) => (typeof p === 'string' ? p : p.name)).join(' & ')).join(' vs ');
}
