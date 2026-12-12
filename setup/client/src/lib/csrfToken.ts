/**
 * csrfToken.ts
 *
 * Module-level CSRF token store.
 *
 * The token is held in JavaScript module memory — it is NEVER written to
 * localStorage, sessionStorage, cookies, or IndexedDB.  This means:
 *  - It survives React re-renders (module scope persists).
 *  - It is lost on a full page reload (the SPA re-fetches it from /api/auth/user).
 *  - It cannot be read by other origins (same-origin JS only).
 */

let _csrfToken: string | null = null;

/** Store the CSRF token in memory.  Pass null to clear it (e.g. on logout). */
export function setCsrfToken(token: string | null): void {
  _csrfToken = token;
}

/** Retrieve the current CSRF token, or null if not yet set. */
export function getCsrfToken(): string | null {
  return _csrfToken;
}
