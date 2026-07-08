/**
 * Single source of truth for the Playwright POM backend base URL used by the
 * Next.js server-side proxy routes.
 *
 * In development we fall back to http://localhost:8000 for convenience.
 * In production a missing PLAYWRIGHT_POM_API_BASE is a deployment error —
 * silently proxying to localhost would "work" on the box but break for every
 * real user — so we fail loudly at request time instead.
 */
export function getPomApiBase(): string {
  const base = process.env.PLAYWRIGHT_POM_API_BASE;
  if (base) return base.replace(/\/+$/, '');
  if (process.env.NODE_ENV !== 'production') return 'http://localhost:8000';
  throw new Error(
    'PLAYWRIGHT_POM_API_BASE is not set. Configure it to point at the FastAPI backend (e.g. http://backend-host:8000).',
  );
}
