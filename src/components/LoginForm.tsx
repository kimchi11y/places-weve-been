/**
 * The login page's body (pages/login.astro draws the postcard around it). Two ways in, and both end
 * the same way: the proof goes to /api/login, which answers with a session cookie if the Allowlist
 * has them. Continue with Google opens Google's window. Email me a link has Firebase mail a sign-in
 * link to whatever address is typed (Firebase can't check our Allowlist first, so the Allowlist is
 * checked when the link is opened); the link comes back to this page, which finishes signing in.
 * The Firebase browser SDK is only loaded when someone presses a button or arrives from a link.
 */
import { useEffect, useRef, useState } from 'react';

interface Props {
  /** the Firebase project's public web config */
  web: { apiKey: string; authDomain: string; projectId: string; appId: string };
  /** the page to go to once signed in */
  next: string;
  /** where to go; the browser's own navigation unless a test says otherwise */
  go?: (url: string) => void;
  /** this page's address, which is the emailed link when someone arrives from one */
  href?: string;
}

type How = 'google' | 'email' | 'link';
type State =
  | { step: 'ready' }
  | { step: 'working'; how: How }
  | { step: 'sent'; email: string }
  // the link was opened on a device that doesn't know which address it went to
  | { step: 'confirm'; wrong: boolean }
  | { step: 'not-listed'; email: string; how: How }
  | { step: 'expired' }
  | { step: 'failed'; message?: string };

/** The address the link was sent to, kept in this browser so opening it here needs no typing. */
const REMEMBERED = 'placesEmailForSignIn';
const remembered = {
  get: () => {
    try {
      return localStorage.getItem(REMEMBERED);
    } catch {
      return null;
    }
  },
  set: (email: string) => {
    try {
      localStorage.setItem(REMEMBERED, email);
    } catch {
      /* the link then asks for the address */
    }
  },
  clear: () => {
    try {
      localStorage.removeItem(REMEMBERED);
    } catch {
      /* nothing to forget */
    }
  },
};

const looksLikeLink = (href: string) => href.includes('oobCode=');
const codeOf = (error: unknown) => (error as { code?: string }).code;

export default function LoginForm({ web, next, go = (url) => window.location.assign(url), href = typeof window === 'undefined' ? '' : window.location.href }: Props) {
  const [state, setState] = useState<State>(looksLikeLink(href) ? { step: 'working', how: 'link' } : { step: 'ready' });
  const [email, setEmail] = useState('');
  const arrived = useRef(false);

  async function firebase() {
    const [{ initializeApp }, sdk] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
    return { sdk, auth: sdk.getAuth(initializeApp(web)) };
  }

  /** Hands Firebase's proof to the site; the site's own session is what counts afterwards. */
  async function exchange(how: How, user: { getIdToken(): Promise<string> }, signOut: () => Promise<unknown>) {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-places-weve-been': '1' },
      body: JSON.stringify({ idToken: await user.getIdToken() }),
    });
    const answer = await response.json().catch(() => ({}));
    await signOut().catch(() => {});
    if (response.ok) return go(next);
    setState(answer.error === 'not-listed' ? { step: 'not-listed', email: String(answer.email ?? ''), how } : { step: 'failed' });
  }

  async function signIn() {
    setState({ step: 'working', how: 'google' });
    try {
      const { sdk, auth } = await firebase();
      const provider = new sdk.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const { user } = await sdk.signInWithPopup(auth, provider);
      await exchange('google', user, () => sdk.signOut(auth));
    } catch (error) {
      const code = codeOf(error);
      // closing the Google window isn't a problem to report
      setState(code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' ? { step: 'ready' } : { step: 'failed' });
    }
  }

  async function sendLink(event: React.FormEvent) {
    event.preventDefault();
    const address = email.trim();
    if (!address) return;
    setState({ step: 'working', how: 'email' });
    try {
      const { sdk, auth } = await firebase();
      // the link comes back to this page, carrying on to where the person was headed
      const back = new URL('/login', href || window.location.href);
      if (next !== '/') back.searchParams.set('next', next);
      await sdk.sendSignInLinkToEmail(auth, address, { url: back.toString(), handleCodeInApp: true });
      remembered.set(address);
      setState({ step: 'sent', email: address });
    } catch (error) {
      setState({ step: 'failed', message: codeOf(error) === 'auth/too-many-requests' ? 'Too many links have been asked for. Please wait a bit, then try again.' : undefined });
    }
  }

  async function finish(address: string) {
    setState({ step: 'working', how: 'link' });
    try {
      const { sdk, auth } = await firebase();
      const { user } = await sdk.signInWithEmailLink(auth, address, href);
      remembered.clear();
      await exchange('link', user, () => sdk.signOut(auth));
    } catch (error) {
      const code = codeOf(error);
      if (code === 'auth/invalid-email') setState({ step: 'confirm', wrong: true });
      else if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') setState({ step: 'expired' });
      else setState({ step: 'failed' });
    }
  }

  // Arriving from the emailed link: finish here if this browser asked for it, otherwise ask which address
  useEffect(() => {
    if (!looksLikeLink(href) || arrived.current) return;
    arrived.current = true;
    (async () => {
      try {
        const { sdk, auth } = await firebase();
        if (!sdk.isSignInWithEmailLink(auth, href)) return setState({ step: 'ready' });
        const known = remembered.get();
        if (known) await finish(known);
        else setState({ step: 'confirm', wrong: false });
      } catch {
        setState({ step: 'failed' });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emailField = (
    <label className="field">
      <span>Your email</span>
      <input type="email" name="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
    </label>
  );

  if (state.step === 'confirm') {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (email.trim()) void finish(email.trim());
        }}
      >
        <p>You opened the link on a different device, so please confirm your email: the address it was sent to.</p>
        {state.wrong && (
          <p className="problem" role="alert">
            That isn’t the address the link was sent to. Please try again.
          </p>
        )}
        {emailField}
        <button className="cta" type="submit">
          Finish signing in
        </button>
      </form>
    );
  }

  if (state.step === 'sent') {
    return (
      <>
        <p role="status">
          Check your email. We sent a sign-in link to <b>{state.email}</b>. Open it on this device to come straight in; it can take a minute to arrive.
        </p>
        <button className="cta" type="button" onClick={() => setState({ step: 'ready' })}>
          Use a different email
        </button>
      </>
    );
  }

  if (state.step === 'working' && state.how === 'link') return <p role="status">Signing you in…</p>;

  const working = state.step === 'working';
  const how = state.step === 'working' || state.step === 'not-listed' ? state.how : null;
  return (
    <>
      {state.step === 'not-listed' && (
        <p className="problem" role="alert">
          <b>{state.email}</b> isn’t on the list. These trips are only for people who were invited, so ask whoever runs this site to add you, or try {state.how === 'google' ? 'another Google account' : 'another email'}.
        </p>
      )}
      {state.step === 'expired' && (
        <p className="problem" role="alert">
          That link has expired or has already been used. Ask for a new one below.
        </p>
      )}
      {state.step === 'failed' && (
        <p className="problem" role="alert">
          {state.message ?? 'We couldn’t sign you in. Please try again.'}
        </p>
      )}
      <button className="cta google" type="button" disabled={working} onClick={signIn}>
        {how === 'google' && working ? 'Signing in…' : state.step === 'not-listed' && state.how === 'google' ? 'Try another Google account' : 'Continue with Google'}
        <span className="arrow" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path fill="#4285F4" d="M21.6 12.23c0-.7-.06-1.37-.18-2H12v3.78h5.38a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.9-1.75 2.98-4.32 2.98-7.3Z" />
            <path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.43l-3.24-2.5c-.9.6-2.04.96-3.38.96-2.6 0-4.8-1.76-5.58-4.12H3.06v2.58A10 10 0 0 0 12 22Z" />
            <path fill="#FBBC05" d="M6.42 13.9a6 6 0 0 1 0-3.8V7.52H3.06a10 10 0 0 0 0 8.96l3.36-2.58Z" />
            <path fill="#EA4335" d="M12 5.98c1.47 0 2.8.5 3.84 1.5l2.88-2.88A9.6 9.6 0 0 0 12 2 10 10 0 0 0 3.06 7.52l3.36 2.58C7.2 7.74 9.4 5.98 12 5.98Z" />
          </svg>
        </span>
      </button>
      <form onSubmit={sendLink}>
        <p>Or have a sign-in link emailed to you.</p>
        {emailField}
        <button className="cta" type="submit" disabled={working}>
          {how === 'email' && working ? 'Sending…' : 'Email me a link'}
        </button>
      </form>
    </>
  );
}
