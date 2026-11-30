// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import LoginForm from '../src/components/LoginForm';
import './dom';

const google = vi.hoisted(() => ({
  signInWithPopup: vi.fn(),
  signOut: vi.fn(async () => {}),
  initializeApp: vi.fn(() => ({})),
}));
vi.mock('firebase/app', () => ({ initializeApp: google.initializeApp }));
vi.mock('firebase/auth', () => ({
  getAuth: () => ({}),
  GoogleAuthProvider: class { setCustomParameters() {} },
  signInWithPopup: google.signInWithPopup,
  signOut: google.signOut,
}));

const web = { apiKey: 'k', authDomain: 'a.firebaseapp.com', projectId: 'p', appId: 'i' };
let server: (body: { idToken: string }) => Response;
let go: Mock<(url: string) => void>;
const fetched: { url: string; init: RequestInit }[] = [];

beforeEach(() => {
  go = vi.fn<(url: string) => void>();
  fetched.length = 0;
  google.signInWithPopup.mockReset().mockResolvedValue({ user: { getIdToken: async () => 'proof' } });
  google.signOut.mockClear();
  server = () => Response.json({ ok: true });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { fetched.push({ url, init }); return server(JSON.parse(init.body as string)); });
});

const show = (next = '/') => render(<LoginForm web={web} next={next} go={go} />);
const press = () => userEvent.click(screen.getByRole('button', { name: /continue with google/i }));

describe('the login page', () => {
  it('invites you to continue with Google', () => {
    show();
    expect((screen.getByRole('button', { name: /continue with google/i }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hands Google’s proof to the site, then goes where you were headed', async () => {
    show('/trips/jeju-2025');
    await press();
    await waitFor(() => expect(go).toHaveBeenCalledWith('/trips/jeju-2025'));
    expect(fetched).toHaveLength(1);
    expect(fetched[0].url).toBe('/api/login');
    expect(fetched[0].init).toMatchObject({ method: 'POST', headers: { 'x-places-weve-been': '1' }, body: JSON.stringify({ idToken: 'proof' }) });
    expect(google.signOut).toHaveBeenCalled(); // the site's own session takes over
  });

  it('shows it is working while it waits, and can’t be pressed twice', async () => {
    let finish!: (r: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => { finish = resolve; }));
    show();
    await press();
    const button = await screen.findByRole('button', { name: /signing in/i });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    finish(Response.json({ ok: true }));
    await waitFor(() => expect(go).toHaveBeenCalled());
  });

  it('says plainly when the email isn’t on the list', async () => {
    server = () => Response.json({ error: 'not-listed', email: 'stranger@example.com' }, { status: 403 });
    show();
    await press();
    const message = await screen.findByRole('alert');
    expect(message.textContent).toContain('stranger@example.com');
    expect(message.textContent).toMatch(/isn’t on the list/i);
    expect(go).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: /try another google account/i }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('lets you try again after that', async () => {
    server = () => Response.json({ error: 'not-listed', email: 'stranger@example.com' }, { status: 403 });
    show();
    await press();
    await screen.findByRole('alert');
    server = () => Response.json({ ok: true });
    await userEvent.click(screen.getByRole('button', { name: /try another google account/i }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stays quiet when you close the Google window', async () => {
    google.signInWithPopup.mockRejectedValue(Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }));
    show();
    await press();
    await waitFor(() => expect((screen.getByRole('button', { name: /continue with google/i }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fetched).toHaveLength(0);
  });

  it('says so when something else goes wrong, and when the site turns the proof away', async () => {
    google.signInWithPopup.mockRejectedValue(new Error('network'));
    show();
    await press();
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn’t sign you in/i);
    google.signInWithPopup.mockResolvedValue({ user: { getIdToken: async () => 'proof' } });
    server = () => Response.json({ error: 'stale' }, { status: 401 });
    await press();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/couldn’t sign you in/i));
    expect(go).not.toHaveBeenCalled();
  });
});
