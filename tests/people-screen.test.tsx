// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Editor from '../src/admin/Editor';
import People from '../src/admin/People';
import './dom';

interface Person { email: string; editor: boolean }

/** Stands in for the People API, keeping the list the way the server would. */
let people: Person[];
let refuse: Response | null;
const calls: { method: string; url: string; body?: unknown; header: string | null }[] = [];

beforeEach(() => {
  people = [{ email: 'ana@example.com', editor: true }, { email: 'bo@example.com', editor: false }];
  refuse = null;
  calls.length = 0;
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body, header: new Headers(init.headers).get('x-places-weve-been') });
    if (url === '/admin/api/trips') return Response.json([]);
    if (refuse && method !== 'GET') return refuse;
    const email = decodeURIComponent(url.replace('/admin/api/people/', ''));
    if (method === 'GET') return Response.json({ you: 'ana@example.com', people });
    if (method === 'POST') { people = [...people, body]; return Response.json(body, { status: 201 }); }
    if (method === 'PUT') { people = people.map((p) => (p.email === email ? { ...p, editor: body.editor } : p)); return Response.json({ email, editor: body.editor }); }
    people = people.filter((p) => p.email !== email);
    return Response.json({ ok: true });
  });
});

const row = (email: string) => screen.getByRole('listitem', { name: email });
const button = (scope: HTMLElement | typeof screen, name: string | RegExp) => (scope === screen ? screen.getByRole<HTMLButtonElement>('button', { name }) : within(scope as HTMLElement).getByRole<HTMLButtonElement>('button', { name }));
async function setup() {
  const view = render(<People />);
  const user = userEvent.setup();
  await screen.findByRole('listitem', { name: 'ana@example.com' });
  return { ...view, user };
}
const writes = () => calls.filter((c) => c.method !== 'GET');

describe('the People screen', () => {
  it('lists everyone with whether they edit, and marks who is signed in', async () => {
    await setup();
    expect(within(row('ana@example.com')).getByText('Editor')).toBeTruthy();
    expect(within(row('ana@example.com')).getByText('You')).toBeTruthy();
    expect(within(row('bo@example.com')).getByText('Viewer')).toBeTruthy();
    expect(within(row('bo@example.com')).queryByText('You')).toBeNull();
  });

  it('adds someone as a viewer, and as an editor when asked', async () => {
    const { user } = await setup();
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'Cy@Example.com');
    await user.click(button(screen, 'Add'));
    expect(await screen.findByRole('listitem', { name: 'cy@example.com' })).toBeTruthy();
    expect(writes()).toEqual([{ method: 'POST', url: '/admin/api/people', body: { email: 'cy@example.com', editor: false }, header: '1' }]);
    expect((screen.getByRole('textbox', { name: 'Email' }) as HTMLInputElement).value).toBe('');

    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'di@example.com');
    await user.click(screen.getByRole('checkbox', { name: 'Can edit trips' }));
    await user.click(button(screen, 'Add'));
    await screen.findByRole('listitem', { name: 'di@example.com' });
    expect(writes()[1].body).toEqual({ email: 'di@example.com', editor: true });
  });

  it('promotes and demotes', async () => {
    const { user } = await setup();
    await user.click(button(row('bo@example.com'), 'Make editor'));
    expect(await within(row('bo@example.com')).findByText('Editor')).toBeTruthy();
    expect(writes()[0]).toMatchObject({ method: 'PUT', url: '/admin/api/people/bo%40example.com', body: { editor: true } });

    await user.click(button(row('bo@example.com'), 'Make viewer'));
    expect(await within(row('bo@example.com')).findByText('Viewer')).toBeTruthy();
    expect(writes()[1].body).toEqual({ editor: false });
  });

  it('removes someone after asking', async () => {
    const { user } = await setup();
    vi.mocked(confirm).mockReturnValueOnce(false);
    await user.click(button(row('bo@example.com'), 'Remove'));
    expect(writes()).toEqual([]);

    await user.click(button(row('bo@example.com'), 'Remove'));
    await vi.waitFor(() => expect(screen.queryByRole('listitem', { name: 'bo@example.com' })).toBeNull());
    expect(writes()[0]).toMatchObject({ method: 'DELETE', url: '/admin/api/people/bo%40example.com' });
  });

  it('warns before you remove yourself', async () => {
    const { user } = await setup();
    await user.click(button(row('ana@example.com'), 'Remove'));
    expect(vi.mocked(confirm).mock.calls[0][0]).toMatch(/you’ll lose access|you will lose access/i);
  });

  it('shows the server’s reason when it refuses, and leaves the list alone', async () => {
    refuse = Response.json({ error: 'ana@example.com is the only editor, so they can’t be removed. Make someone else an editor first.' }, { status: 409 });
    const { user } = await setup();
    await user.click(button(row('ana@example.com'), 'Remove'));
    expect((await screen.findByRole('alert')).textContent).toContain('only editor');
    expect(screen.getByRole('listitem', { name: 'ana@example.com' })).toBeTruthy();
  });

  it('says so when the site keeps no list of people', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ error: 'This site doesn’t keep a list of people.' }, { status: 404 }));
    render(<People />);
    expect((await screen.findByRole('alert')).textContent).toContain('doesn’t keep a list');
  });
});

describe('the People screen in the editor', () => {
  it('opens from the sidebar on sites with an Allowlist, and goes back to the trips', async () => {
    const user = userEvent.setup();
    render(<Editor people />);
    await user.click(await screen.findByRole('button', { name: 'People' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'People' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Trips' }));
    expect(screen.getByRole('heading', { level: 2, name: /Pick a trip/ })).toBeTruthy();
  });

  it('has no People button on sites without one', async () => {
    render(<Editor />);
    await screen.findByRole('button', { name: '+ New trip' });
    expect(screen.queryByRole('button', { name: 'People' })).toBeNull();
  });
});
