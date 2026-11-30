// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GlobeExplorer from '../src/components/GlobeExplorer';
import type { GlobeOptions } from '../src/lib/globe/engine';
import { exampleTrip } from './dom';

const globe = vi.hoisted(() => ({
  options: null as unknown as GlobeOptions,
  focus: vi.fn(), reset: vi.fn(), peek: vi.fn(), unpeek: vi.fn(), hold: vi.fn(), resize: vi.fn(), destroy: vi.fn(),
}));
vi.mock('../src/lib/globe/engine', () => ({ createGlobe: (options: GlobeOptions) => { globe.options = options; return globe; } }));

const jeju = exampleTrip('jeju', 'Jeju', ['Seogwipo', 'Seongsan']);
const hanoi = exampleTrip('hanoi', 'Hanoi', ['Lake']);
const setup = (url = '/') => {
  history.replaceState(null, '', url);
  const view = render(<GlobeExplorer trips={[jeju, hanoi]} stats={{ trips: 2, countries: 1, days: 10 }} canEdit={false} />);
  return { ...view, user: userEvent.setup() };
};
const sheet = () => document.querySelector<HTMLElement>('.sheet')!;
const isOpen = () => sheet().classList.contains('open');
const searching = () => document.body.classList.contains('search-open');

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('innerWidth', 1200);
  vi.stubGlobal('scrollY', 0);
});

describe('opening trips', () => {
  it('opens a pin, and gives the trip its own address', () => {
    setup();
    act(() => globe.options.onSelect(jeju, 1));
    expect(location.search).toBe('?trip=jeju');
    expect(globe.focus).toHaveBeenLastCalledWith(jeju, 1);
    expect(isOpen()).toBe(true);
  });

  it('opens the trip in the address, or nothing when there is no such trip', () => {
    setup('/?trip=hanoi').unmount();
    expect(globe.focus).toHaveBeenCalledWith(hanoi, 0);
    expect(globe.destroy).toHaveBeenCalled();
    setup('/?trip=nope');
    expect(isOpen()).toBe(false);
  });

  it('only changes stop when the open trip is picked again', () => {
    setup('/?trip=jeju');
    const entries = history.length;
    act(() => globe.options.onSelect(jeju, 1)); // the globe's callbacks see the latest state
    expect(history.length).toBe(entries);
    expect(globe.focus).toHaveBeenLastCalledWith(jeju, 1);
  });

  it('closes when arrived at directly, without leaving the site', async () => {
    const { user } = setup('/?trip=jeju');
    await user.keyboard('{Escape}');
    expect(location.search).toBe('');
    expect(isOpen()).toBe(false);
  });

  it('follows Back', async () => {
    setup();
    act(() => globe.options.onSelect(jeju, 0));
    history.back();
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(globe.reset).toHaveBeenCalled();
  });

  it('holds the globe while choosing between trips', async () => {
    const { user } = setup();
    act(() => globe.options.onCluster([jeju, hanoi]));
    expect(globe.hold).toHaveBeenLastCalledWith(true);
    await user.keyboard('{Escape}');
    expect(globe.hold).toHaveBeenLastCalledWith(false);
    expect(isOpen()).toBe(false);
  });
});

describe('the Edit button', () => {
  const show = (canEdit: boolean) => render(<GlobeExplorer trips={[jeju]} stats={{ trips: 1, countries: 1, days: 5 }} canEdit={canEdit} />);

  it('takes editors to the editor, and nobody else sees it', () => {
    history.replaceState(null, '', '/');
    show(false).unmount();
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    show(true);
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe('/admin');
  });
});

describe('the Sign out button on the home page', () => {
  const show = (canSignOut?: boolean) => render(<GlobeExplorer trips={[jeju]} stats={{ trips: 1, countries: 1, days: 5 }} canEdit={false} canSignOut={canSignOut} />);

  it('shows only where the site has its own sign-in', () => {
    history.replaceState(null, '', '/');
    show().unmount();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    show(false).unmount();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    show(true);
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });
});

describe('a site without trips', () => {
  const empty = (canEdit: boolean) => render(<GlobeExplorer trips={[]} stats={{ trips: 0, countries: 0, days: 0 }} canEdit={canEdit} />);

  it('points only editors to the editor', () => {
    history.replaceState(null, '', '/');
    empty(false).unmount();
    expect(screen.queryByRole('link', { name: 'trip editor' })).toBeNull();
    empty(true);
    expect(screen.getByRole('link', { name: 'trip editor' })).toBeTruthy();
  });

  it('tells everyone else there’s nothing yet', () => {
    history.replaceState(null, '', '/');
    empty(false);
    expect(screen.getByText('No trips here yet.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'trip editor' })).toBeNull();
  });
});

describe('keys', () => {
  it('goes round the stops with the arrows', async () => {
    const { user } = setup('/?trip=jeju');
    await user.keyboard('{ArrowLeft}');
    expect(globe.focus).toHaveBeenLastCalledWith(jeju, 1);
    await user.keyboard('{ArrowRight}');
    expect(globe.focus).toHaveBeenLastCalledWith(jeju, 0);
  });

  it('opens search with / or Ctrl+K, and Escape closes it before the trip', async () => {
    const { user } = setup('/?trip=jeju');
    await user.keyboard('/');
    expect(searching()).toBe(true);
    await user.keyboard('{Escape}');
    expect([searching(), isOpen()]).toEqual([false, true]);
    await user.keyboard('{Control>}k{/Control}');
    expect(searching()).toBe(true);
    await user.type(screen.getByRole('combobox'), 'a/b');
    expect(screen.getByRole<HTMLInputElement>('combobox').value).toBe('a/b');
  });

  it('opens a search result', async () => {
    const { user } = setup();
    await user.keyboard('/');
    await user.type(screen.getByRole('combobox'), 'seongsan{Enter}');
    expect(searching()).toBe(false);
    expect(globe.focus).toHaveBeenLastCalledWith(jeju, 1);
  });
});

describe('the globe while searching', () => {
  const closings: [string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>][] = [
    ['Escape', (user) => user.keyboard('{Escape}')],
    ['the close button', (user) => user.click(screen.getByRole('button', { name: 'Close search' }))],
    ['a click outside', (user) => user.click(document.querySelector('.palette-bg')!)],
  ];
  it.each(closings)('turns again after closing with %s', async (_, close) => {
    const { user } = setup();
    await user.keyboard('/');
    expect(globe.peek).toHaveBeenLastCalledWith(jeju);
    globe.unpeek.mockClear();
    await close(user);
    expect(globe.unpeek).toHaveBeenCalled();
  });

  it('turns again even if the window got narrow or scrolled meanwhile', async () => {
    const { user } = setup();
    await user.keyboard('/');
    globe.unpeek.mockClear();
    vi.stubGlobal('innerWidth', 400);
    vi.stubGlobal('scrollY', 5000);
    await user.keyboard('{Escape}');
    expect(globe.unpeek).toHaveBeenCalled();
  });

  it('stays still on phones', async () => {
    vi.stubGlobal('innerWidth', 400);
    const { user } = setup();
    await user.keyboard('/');
    expect(globe.peek).not.toHaveBeenCalled();
  });

  it('stays held when search closes back onto the trip picker', async () => {
    const { user } = setup();
    act(() => globe.options.onCluster([jeju, hanoi]));
    await user.keyboard('/');
    await user.keyboard('{Escape}');
    expect(globe.hold).toHaveBeenLastCalledWith(true);
    expect(globe.hold.mock.invocationCallOrder.at(-1)!).toBeGreaterThan(globe.unpeek.mock.invocationCallOrder.at(-1) ?? 0);
  });
});
