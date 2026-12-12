/**
 * useAuth.ts — App is publicly accessible; no login required.
 *
 * Returns a stable { isAuthenticated: true, isLoading: false } so any
 * remaining call sites compile and behave correctly without change.
 * logout is a no-op (no session to destroy).
 */

export function useAuth() {
  return {
    isAuthenticated: true as const,
    isLoading: false as const,
    csrfToken: null as null,
    logout: () => {},
    logoutLoading: false as const,
  };
}
