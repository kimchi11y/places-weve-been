import { ValidationError } from '../../../../schema/trip';
import { json, readJson, route } from '../../../../server/http';
import { peopleOrNotFound } from '../../../../server/people';
import { NotFoundError } from '../../../../server/stores/trip-store';

const notListed = (email: string) => new NotFoundError(`${email} isn’t on the list.`);

export const PUT = route(async ({ params, request }) => {
  const people = peopleOrNotFound();
  const { editor } = (await readJson(request)) ?? {};
  if (typeof editor !== 'boolean') throw new ValidationError(['Say whether they may edit (editor: true or false).']);
  const entry = await people.get(params.email!);
  if (!entry) throw notListed(params.email!);
  await people.add(entry.email, editor);
  return json({ email: entry.email, editor });
});

export const DELETE = route(async ({ params }) => {
  const people = peopleOrNotFound();
  const entry = await people.get(params.email!);
  if (!entry) throw notListed(params.email!);
  await people.remove(entry.email);
  return json({ ok: true });
});
