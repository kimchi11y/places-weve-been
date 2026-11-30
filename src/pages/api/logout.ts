/** Ends the session: the cookie is cleared. (Signing in again needs Google again.) */
import type { APIRoute } from 'astro';
import { fromThisSite, overHttps } from '../../server/auth/login-request';
import { json } from '../../server/http';
import { auth } from '../../server/runtime';

export const POST: APIRoute = ({ request, url }) => {
  const login = auth()?.login;
  if (!login) return new Response('Not found', { status: 404 });
  if (!fromThisSite(request)) return json({ error: 'Sign out from the site.' }, 403);
  const response = json({ ok: true });
  response.headers.set('set-cookie', login.endSession({ secure: overHttps(request, url) }));
  return response;
};
