import { useEffect, useState, type SyntheticEvent } from 'react';
import { api } from './api';

interface Person { email: string; editor: boolean }

/** Who may sign in to the site, and who of them may edit (the Allowlist). Only on sites that keep one. */
export default function People({ onClose }: { onClose?: () => void }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [you, setYou] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [editor, setEditor] = useState(false);

  useEffect(() => {
    api<{ you: string; people: Person[] }>('/people')
      .then((data) => { setPeople(data.people); setYou(data.you); })
      .catch((err: Error) => setError(err.message));
  }, []);

  /** Runs one change at a time. The server decides what's allowed, and its reason is shown as it is. */
  async function change(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const byEmail = (list: Person[]) => [...list].sort((a, b) => a.email.localeCompare(b.email));
  const path = (person: string) => `/people/${encodeURIComponent(person)}`;

  const add = (e: SyntheticEvent) => {
    e.preventDefault();
    return change(async () => {
      const added = await api<Person>('/people', { method: 'POST', body: JSON.stringify({ email: email.trim().toLowerCase(), editor }) });
      setPeople((list) => byEmail([...(list ?? []), added]));
      setEmail('');
      setEditor(false);
    });
  };
  const setEditing = (person: Person, value: boolean) =>
    change(async () => {
      await api(path(person.email), { method: 'PUT', body: JSON.stringify({ editor: value }) });
      setPeople((list) => (list ?? []).map((p) => (p.email === person.email ? { ...p, editor: value } : p)));
    });
  const remove = (person: Person) => {
    const self = person.email === you;
    const sure = self
      ? `Remove yourself (${person.email})? You’ll lose access to the site, and only another editor could add you back.`
      : `Remove ${person.email}? They won’t be able to sign in, and will be signed out within about a minute.`;
    if (!confirm(sure)) return;
    return change(async () => {
      await api(path(person.email), { method: 'DELETE' });
      setPeople((list) => (list ?? []).filter((p) => p.email !== person.email));
    });
  };

  return (
    <div className="form people">
      <div className="card-head">
        <h2>People</h2>
        {onClose && <button className="btn small" onClick={onClose}>Trips</button>}
      </div>
      <p className="hint">
        Only people on this list can sign in. Editors can also change trips and this list. Changes take effect within about a minute.
      </p>
      {error && <p role="alert" className="people-error">{error}</p>}

      <form className="card people-add" onSubmit={add}>
        <label className="field">
          <span className="label">Email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
        </label>
        <label className="switch">
          <input type="checkbox" checked={editor} onChange={(e) => setEditor(e.target.checked)} />
          Can edit trips
        </label>
        <button className="btn primary" type="submit" disabled={busy || !email.trim()}>Add</button>
      </form>

      {people && (
        <ul className="card people-list" inert={busy}>
          {people.map((person) => (
            <li key={person.email} aria-label={person.email}>
              <span className="who">
                {person.email}
                {person.email === you && <em className="badge">You</em>}
              </span>
              <span className="role">{person.editor ? 'Editor' : 'Viewer'}</span>
              <button className="btn small" onClick={() => setEditing(person, !person.editor)}>
                {person.editor ? 'Make viewer' : 'Make editor'}
              </button>
              <button className="btn small danger" onClick={() => remove(person)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
