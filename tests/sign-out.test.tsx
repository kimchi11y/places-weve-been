// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import SignOutButton from '../src/components/SignOutButton';
import './dom';

const calls: { url: string; init: RequestInit }[] = [];
let answer: () => Response;

beforeEach(() => {
  calls.length = 0;
  answer = () => Response.json({ ok: true });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  });
});

describe('the Sign out button', () => {
  it('asks the site to end the session, from the site, and then goes to the sign-in page', async () => {
    const go = vi.fn();
    render(<SignOutButton go={go} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/logout');
    expect(calls[0].init.method).toBe('POST');
    expect(new Headers(calls[0].init.headers).get('x-places-weve-been')).toBe('1');
    expect(go).toHaveBeenCalledExactlyOnceWith('/login');
  });

  it('stays put and offers another try when the site could not end the session', async () => {
    answer = () => Response.json({ error: 'no' }, { status: 500 });
    const go = vi.fn();
    render(<SignOutButton go={go} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/couldn.t sign you out/i);
    answer = () => Response.json({ ok: true });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(go).toHaveBeenCalledExactlyOnceWith('/login');
  });

  it('stays put and offers another try when the site cannot be reached', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    const go = vi.fn();
    render(<SignOutButton go={go} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    expect(go).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
});
