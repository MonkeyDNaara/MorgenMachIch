/**
 * Opens an app page right after signing in, with a full page load. A client
 * navigation can hang on the sign-in page: while signed out, Next prefetches
 * links to app pages ("← Back"), the login gate in `proxy.ts` answers with a
 * redirect to /sign-in, and `router.replace()` reuses that cached redirect.
 * `path` must be an app path; anything from a URL goes through `safeNextPath`.
 */
export function enterApp(path: string): void {
  window.location.replace(path);
}
