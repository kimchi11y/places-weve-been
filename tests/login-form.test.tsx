// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import LoginForm from '../src/components/LoginForm';
import './dom';

const google = vi.hoisted(() => ({
  signInWithPopup: vi.fn(),
  signOut: vi.fn(async () => {}),
  sendSignInLinkToEmail: vi.fn(async () => {}),
  isSignInWithEmailLink: vi.fn((_auth: unknown, href: string) => href.includes('oobCode=')),
  signInWithEmailLink: vi.fn(),
  initializeApp: vi.fn(() => ({})),
}));
vi.mock('firebase/app', () => ({ initializeApp: google.initializeApp }));
vi.mock('firebase/auth', () => ({
  getAuth: () => ({}),
  GoogleAuthProvider: class { setCustomParameters() {} },
  signInWithPopup: google.signInWithPopup,
  signOut: google.signOut,
  sendSignInLinkToEmail: google.sendSignInLinkToEmail,
  isSignInWithEmailLink: google.isSignInWithEmailLink,
  signInWithEmailLink: google.signInWithEmailLink,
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
  google.sendSignInLinkToEmail.mockReset().mockResolvedValue(undefined);
  google.signInWithEmailLink.mockReset().mockResolvedValue({ user: { getIdToken: async () => 'link-proof' } });
  localStorage.clear();
  server = () => Response.json({ ok: true });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { fetched.push({ url, init }); return server(JSON.parse(init.body as string)); });
});

const show = (next = '/', href = 'https://atlas.example/login') => render(<LoginForm web={web} next={next} go={go} href={href} />);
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

const LINK = 'https://atlas.example/login?next=%2Ftrips%2Fjeju-2025&apiKey=k&oobCode=abc&mode=signIn';
const emailMe = async (address: string) => {
  await userEvent.type(screen.getByLabelText(/your email/i), address);
  await userEvent.click(screen.getByRole('button', { name: /email me a link/i }));
};

describe('signing in with an emailed link: asking for it', () => {
  it('has Firebase email a link that comes back to the login page and the page you were headed to', async () => {
    show('/trips/jeju-2025');
    await emailMe('Ana@Example.com');
    await screen.findByText(/check your email/i);
    expect(google.sendSignInLinkToEmail).toHaveBeenCalledWith(expect.anything(), 'Ana@Example.com', {
      url: 'https://atlas.example/login?next=%2Ftrips%2Fjeju-2025',
      handleCodeInApp: true,
    });
    expect(screen.getByRole('status').textContent).toContain('Ana@Example.com');
    expect(fetched).toHaveLength(0); // nothing is asked of the site until the link is opened
    expect(localStorage.getItem('placesEmailForSignIn')).toBe('Ana@Example.com');
  });

  it('asks Firebase to send to any address; the Allowlist is only checked at sign-in', async () => {
    show();
    await emailMe('stranger@example.com');
    await screen.findByText(/check your email/i);
    expect(google.sendSignInLinkToEmail).toHaveBeenCalledTimes(1);
  });

  it('says so when the link couldn’t be sent, including when Firebase says to slow down', async () => {
    google.sendSignInLinkToEmail.mockRejectedValue(Object.assign(new Error('x'), { code: 'auth/too-many-requests' }));
    show();
    await emailMe('ana@example.com');
    expect((await screen.findByRole('alert')).textContent).toMatch(/too many|a bit/i);
    expect(localStorage.getItem('placesEmailForSignIn')).toBeNull();
  });
});

describe('signing in with an emailed link: opening it', () => {
  it('on the same device, signs in with the remembered email and goes where you were headed', async () => {
    localStorage.setItem('placesEmailForSignIn', 'ana@example.com');
    show('/trips/jeju-2025', LINK);
    await waitFor(() => expect(go).toHaveBeenCalledWith('/trips/jeju-2025'));
    expect(google.signInWithEmailLink).toHaveBeenCalledWith(expect.anything(), 'ana@example.com', LINK);
    expect(fetched[0]).toMatchObject({ url: '/api/login', init: { method: 'POST', body: JSON.stringify({ idToken: 'link-proof' }) } });
    expect(google.signOut).toHaveBeenCalled();
    expect(localStorage.getItem('placesEmailForSignIn')).toBeNull();
  });

  it('on another device, asks which email the link was sent to, then works', async () => {
    show('/trips/jeju-2025', LINK);
    expect(await screen.findByText(/confirm your email/i)).toBeTruthy();
    expect(google.signInWithEmailLink).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/your email/i), 'ana@example.com');
    await userEvent.click(screen.getByRole('button', { name: /finish signing in/i }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('/trips/jeju-2025'));
    expect(google.signInWithEmailLink).toHaveBeenCalledWith(expect.anything(), 'ana@example.com', LINK);
  });

  it('asks again when the email typed isn’t the one the link went to', async () => {
    google.signInWithEmailLink.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'auth/invalid-email' }));
    show('/', LINK);
    await userEvent.type(await screen.findByLabelText(/your email/i), 'wrong@example.com');
    await userEvent.click(screen.getByRole('button', { name: /finish signing in/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/isn’t the address the link was sent to/i);
    expect(go).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText(/your email/i));
    await userEvent.type(screen.getByLabelText(/your email/i), 'ana@example.com');
    await userEvent.click(screen.getByRole('button', { name: /finish signing in/i }));
    await waitFor(() => expect(go).toHaveBeenCalled());
  });

  it('says plainly when the email isn’t on the list, with no way in', async () => {
    localStorage.setItem('placesEmailForSignIn', 'stranger@example.com');
    server = () => Response.json({ error: 'not-listed', email: 'stranger@example.com' }, { status: 403 });
    show('/', LINK);
    const message = await screen.findByRole('alert');
    expect(message.textContent).toContain('stranger@example.com');
    expect(message.textContent).toMatch(/isn’t on the list/i);
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /email me a link/i })).toBeTruthy(); // can try another address
  });

  it('says when the link has been used or has expired, and lets you ask for a new one', async () => {
    localStorage.setItem('placesEmailForSignIn', 'ana@example.com');
    google.signInWithEmailLink.mockRejectedValue(Object.assign(new Error('x'), { code: 'auth/invalid-action-code' }));
    show('/', LINK);
    expect((await screen.findByRole('alert')).textContent).toMatch(/expired|already been used/i);
    expect(screen.getByRole('button', { name: /email me a link/i })).toBeTruthy();
  });

  it('ignores a page address that isn’t a sign-in link', async () => {
    show('/', 'https://atlas.example/login?next=%2F');
    expect(screen.getByRole('button', { name: /email me a link/i })).toBeTruthy();
    expect(google.signInWithEmailLink).not.toHaveBeenCalled();
  });
});
