/** The People API's shared parts (src/pages/admin/api/people/). */
import { people } from './runtime';
import { NotFoundError } from './stores/trip-store';

/** Only backends with an Allowlist have people to manage. */
export function peopleOrNotFound() {
  const found = people();
  if (!found) throw new NotFoundError('This site doesn’t keep a list of people. Who may edit is set up outside the site (EDITORS).');
  return found;
}
