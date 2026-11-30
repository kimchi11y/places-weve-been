import { useState, type ReactNode } from 'react';

interface Props {
  className?: string;
  /** What shows on the button; "Sign out" by default */
  children?: ReactNode;
  /** Where to go once signed out (a test can look instead of leaving the page) */
  go?: (url: string) => void;
}

/**
 * Ends the session on a site that has its own sign-in (Firebase) and goes to the sign-in page.
 * The site's `x-places-weve-been` header is what tells /api/logout the request came from here.
 */
export default function SignOutButton({ className, children, go = (url) => window.location.assign(url) }: Props) {
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle');

  async function signOut() {
    setState('working');
    try {
      const response = await fetch('/api/logout', { method: 'POST', headers: { 'x-places-weve-been': '1' } });
      if (!response.ok) throw new Error(String(response.status));
      go('/login');
    } catch {
      setState('failed');
    }
  }

  return (
    <>
      <button type="button" className={className} disabled={state === 'working'} onClick={signOut}>
        {children ?? 'Sign out'}
      </button>
      {state === 'failed' && <span role="alert" className="sign-out-error">Couldn’t sign you out. Try again.</span>}
    </>
  );
}
