/**
 * Where the login page hands over proof that someone signed in with Google (an ID token). If the
 * Allowlist has them, the answer carries the session cookie; otherwise nothing is set.
 */
import type { APIRoute } from 'astro';
import { fromThisSite, overHttps } from '../../server/auth/login-request';
import { json } from '../../server/http';
import { auth } from '../../server/runtime';

export const POST: APIRoute = async ({ request, url }) => {
  const login = auth()?.login;
  if (!login) return new Response('Not found', { status: 404 });
  if (!fromThisSite(request)) return json({ error: 'Sign in from the login page.' }, 403);

  const body = await request.json().catch(() => null);
  const idToken = typeof body?.idToken === 'string' ? body.idToken : '';
  if (!idToken) return json({ error: 'invalid' }, 400);

  const result = await login.createSession(idToken, { secure: overHttps(request, url) });
  if (result.ok) {
    const response = json({ ok: true });
    response.headers.set('set-cookie', result.setCookie);
    return response;
  }
  if (result.reason === 'not-listed') return json({ error: 'not-listed', email: result.email }, 403);
  return json({ error: result.reason }, 401);
};
