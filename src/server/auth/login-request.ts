/** Small checks the login routes and page share. */

/** The page to go to after signing in: one on this site (not the login routes), otherwise the globe. */
export function nextPage(wanted: string | null | undefined) {
  if (!wanted || !wanted.startsWith('/') || wanted.startsWith('//') || wanted.includes('\\')) return '/';
  const path = wanted.split(/[?#]/)[0];
  return path === '/login' || path.startsWith('/api/') ? '/' : wanted;
}

/** Other websites open in the same browser can't add this header without permission (same as the editor's). */
export const fromThisSite = (request: Request) => request.headers.get('x-places-weve-been') === '1';

/** Whether the site is reached over https, also behind a proxy that ends it (Cloud Run). */
export const overHttps = (request: Request, url: URL) => url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
