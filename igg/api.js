// acc/lib/api.js
// With rewrites/proxy we keep BASE_URL empty = same-origin
const BASE_URL = process.env.NEXT_PUBLIC_API_URL || '';

export async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    // Optional: disable Next caching for dynamic API calls
    cache: 'no-store'
  });

  if (!res.ok) {
    let msg;
    try { msg = await res.json(); } catch { msg = await res.text(); }
    const err = typeof msg === 'string' ? msg : (msg?.error || res.statusText);
    throw new Error(`API ${res.status}: ${err}`);
  }
  return res.json();
}
