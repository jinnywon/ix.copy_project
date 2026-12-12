// URL prefix when the app is served under a sub-path (ix.timelesscommercial.com.au/accounts).
// Set NEXT_PUBLIC_BASE_PATH=/accounts at BUILD time; empty for local dev. next.config.ts uses the same value.
// Next adds basePath to <Link> and routing, but NOT to fetch(), form actions or redirects — use this for those.
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
