/**
 * apiFetch.ts
 *
 * Drop-in replacement for `fetch()` that automatically attaches the
 * session CSRF token as the `X-CSRF-Token` request header on every
 * state-changing method (POST, PUT, PATCH, DELETE).
 *
 * Safe methods (GET, HEAD, OPTIONS) are passed through unchanged.
 *
 * Usage — replace:
 *   fetch("/api/foo", { method: "POST", body: fd })
 * with:
 *   apiFetch("/api/foo", { method: "POST", body: fd })
 *
 * The token is read from the in-memory module store (csrfToken.ts) —
 * it is never read from or written to any persistent storage.
 */

import { getCsrfToken } from "./csrfToken";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function apiFetch(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();

  if (SAFE_METHODS.has(method)) {
    return fetch(url, init);
  }

  // For state-changing methods, inject the CSRF token header.
  const headers = new Headers(init?.headers);
  const token = getCsrfToken();
  if (token) {
    headers.set("X-CSRF-Token", token);
  }

  return fetch(url, { ...init, headers });
}
