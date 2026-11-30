/**
 * The login page's body (pages/login.astro draws the postcard around it): Continue with Google,
 * then the proof goes to /api/login, which answers with a session cookie if the Allowlist has them.
 * The Firebase browser SDK is only loaded when someone presses the button.
 */
import { useState } from 'react';

interface Props {
  /** the Firebase project's public web config */
  web: { apiKey: string; authDomain: string; projectId: string; appId: string };
  /** the page to go to once signed in */
  next: string;
  /** where to go; the browser's own navigation unless a test says otherwise */
  go?: (url: string) => void;
}

type State = { step: 'ready' } | { step: 'working' } | { step: 'not-listed'; email: string } | { step: 'failed' };

export default function LoginForm({ web, next, go = (url) => window.location.assign(url) }: Props) {
  const [state, setState] = useState<State>({ step: 'ready' });

  async function signIn() {
    setState({ step: 'working' });
    try {
      const [{ initializeApp }, { getAuth, GoogleAuthProvider, signInWithPopup, signOut }] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
      const auth = getAuth(initializeApp(web));
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const { user } = await signInWithPopup(auth, provider);
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-places-weve-been': '1' },
        body: JSON.stringify({ idToken: await user.getIdToken() }),
      });
      const answer = await response.json().catch(() => ({}));
      // Google's part is done; from here the site's own session is what counts
      await signOut(auth).catch(() => {});
      if (response.ok) return go(next);
      setState(answer.error === 'not-listed' ? { step: 'not-listed', email: String(answer.email ?? '') } : { step: 'failed' });
    } catch (error) {
      const code = (error as { code?: string }).code;
      // closing the Google window isn't a problem to report
      setState(code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' ? { step: 'ready' } : { step: 'failed' });
    }
  }

  const working = state.step === 'working';
  return (
    <>
      {state.step === 'not-listed' && (
        <p className="problem" role="alert">
          <b>{state.email}</b> isn’t on the list. These trips are only for people who were invited, so ask whoever runs this site to add you, or try another Google account.
        </p>
      )}
      {state.step === 'failed' && (
        <p className="problem" role="alert">
          We couldn’t sign you in. Please try again.
        </p>
      )}
      <button className="cta google" type="button" disabled={working} onClick={signIn}>
        {working ? 'Signing in…' : state.step === 'not-listed' ? 'Try another Google account' : 'Continue with Google'}
        <span className="arrow" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path fill="#4285F4" d="M21.6 12.23c0-.7-.06-1.37-.18-2H12v3.78h5.38a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.9-1.75 2.98-4.32 2.98-7.3Z" />
            <path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.43l-3.24-2.5c-.9.6-2.04.96-3.38.96-2.6 0-4.8-1.76-5.58-4.12H3.06v2.58A10 10 0 0 0 12 22Z" />
            <path fill="#FBBC05" d="M6.42 13.9a6 6 0 0 1 0-3.8V7.52H3.06a10 10 0 0 0 0 8.96l3.36-2.58Z" />
            <path fill="#EA4335" d="M12 5.98c1.47 0 2.8.5 3.84 1.5l2.88-2.88A9.6 9.6 0 0 0 12 2 10 10 0 0 0 3.06 7.52l3.36 2.58C7.2 7.74 9.4 5.98 12 5.98Z" />
          </svg>
        </span>
      </button>
    </>
  );
}
