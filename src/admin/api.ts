/** The editor's calls to the site's own API (src/pages/admin/api/). */

const API = '/admin/api';

export class ApiError extends Error {
  constructor(message: string, public errors: string[] = []) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('x-places-weve-been', '1');
  if (typeof init.body === 'string') headers.set('content-type', 'application/json');
  const res = await fetch(API + path, { ...init, headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error ?? `Something went wrong (${res.status})`, data.errors ?? []);
  }
  return res.json().catch(() => {
    throw new ApiError('The server sent an unexpected answer. You may need to sign in again in another tab.');
  });
}
