/** Small checks the login routes and page share. */

/**
 * The page to go to after signing in: one on this site (not the login routes), otherwise the globe.
 * Browsers drop tabs and newlines from a URL, so `/<TAB>/evil.com` would become `//evil.com`; control
 * characters are refused, and the result is rebuilt from what the URL parser makes of it.
 */
export function nextPage(wanted: string | null | undefined) {
  // eslint-disable-next-line no-control-regex
  if (!wanted || !wanted.startsWith('/') || wanted.includes('\\') || /[\u0000-\u001f\u007f-\u009f]/.test(wanted)) return '/';
  let url: URL;
  try {
    url = new URL(wanted, 'http://x');
  } catch {
    return '/';
  }
  if (url.origin !== 'http://x' || url.pathname.startsWith('//')) return '/';
  if (url.pathname === '/login' || url.pathname.startsWith('/api/')) return '/';
  return url.pathname + url.search + url.hash;
}

/** Other websites open in the same browser can't add this header without permission (same as the editor's). */
export const fromThisSite = (request: Request) => request.headers.get('x-places-weve-been') === '1';

/** Whether the site is reached over https, also behind a proxy that ends it (Cloud Run). */
export const overHttps = (request: Request, url: URL) => url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
