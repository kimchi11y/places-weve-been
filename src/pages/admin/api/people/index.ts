import { ValidationError } from '../../../../schema/trip';
import { normalizeEmail } from '../../../../server/auth/allowlist';
import { json, readJson, route } from '../../../../server/http';
import { peopleOrNotFound } from '../../../../server/people';

export const GET = route(async ({ locals }) => {
  const people = await peopleOrNotFound().list();
  return json({ you: locals.viewer?.email ?? '', people });
});

export const POST = route(async ({ request }) => {
  const people = peopleOrNotFound();
  const { email, editor } = (await readJson(request)) ?? {};
  const address = typeof email === 'string' ? normalizeEmail(email) : '';
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(address)) throw new ValidationError([`“${email ?? ''}” isn’t an email address.`]);
  if (await people.get(address)) return json({ error: `${address} is already on the list.` }, 409);
  await people.add(address, editor === true);
  return json({ email: address, editor: editor === true }, 201);
});
