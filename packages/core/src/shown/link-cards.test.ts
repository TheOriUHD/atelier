import { describe, expect, it, vi } from 'vitest';
import { LinkCard } from '@atelier/protocol';
import { LinkCards } from './link-cards.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const REPO = { name: 'strings', owner: { login: 'crew', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }, description: 'Known file names', stargazers_count: 12_345, forks_count: 1, language: 'C#', license: { spdx_id: 'MIT' }, pushed_at: '2022-07-07T21:59:15Z', archived: true };

/** Answers each address from the table; anything else is a 404. */
const site = (table: Record<string, unknown>) =>
  vi.fn(async (url: string | URL | Request) => {
    const body = table[String(url)];
    if (body instanceof Uint8Array) return new Response(new Blob([body as Uint8Array<ArrayBuffer>]), { headers: { 'content-type': 'image/png' } });
    return body === undefined ? new Response('no', { status: 404 }) : Response.json(body);
  });

describe('LinkCards', () => {
  it('makes a repository’s card, with its picture along', async () => {
    const fetch = site({ 'https://api.github.com/repos/crew/strings': REPO, 'https://avatars.githubusercontent.com/u/1?v=4&s=96': PNG });
    const card = await new LinkCards(fetch as never).card('https://github.com/crew/strings/blob/main/x.txt');
    expect(LinkCard.parse(card)).toEqual({
      site: 'github',
      title: 'strings',
      by: 'crew',
      text: 'Known file names',
      state: { text: 'Archived', tone: 'muted' },
      picture: { src: 'data:image/png;base64,iVBORw==', shape: 'avatar' },
      facts: [{ kind: 'star', text: '12.3k stars' }, { kind: 'fork', text: '1 fork' }, { kind: 'language', text: 'C#' }, { kind: 'license', text: 'MIT' }, { kind: 'updated', text: 'Updated Jul 2022' }],
    });
  });

  it('asks once an hour, and leaves a site that refuses alone for a few minutes', async () => {
    let now = 0;
    const fetch = site({ 'https://api.github.com/repos/crew/strings': { ...REPO, owner: { login: 'crew' } } });
    const cards = new LinkCards(fetch as never, () => now);
    await Promise.all([cards.card('https://github.com/crew/strings'), cards.card('https://github.com/crew/strings/')]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await cards.card('https://github.com/crew/gone')).toBeNull();
    expect(await cards.card('https://github.com/crew/gone')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    now = 6 * 60_000;
    await cards.card('https://github.com/crew/gone');
    await cards.card('https://github.com/crew/strings');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('asks no other site, and takes no picture from elsewhere', async () => {
    const fetch = site({ 'https://api.github.com/repos/crew/strings': { ...REPO, owner: { login: 'crew', avatar_url: 'https://evil.test/a.png' } }, 'https://evil.test/a.png?s=96': PNG });
    const cards = new LinkCards(fetch as never);
    expect(await cards.card('https://evil.test/?q=secret')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect((await cards.card('https://github.com/crew/strings'))?.picture).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('tells a merged pull request from a closed issue', async () => {
    const fetch = site({
      'https://api.github.com/repos/a/b/issues/1': { title: 'Fix', state: 'closed', pull_request: { merged_at: '2026-01-01T00:00:00Z' }, comments: 2 },
      'https://api.github.com/repos/a/b/issues/2': { title: 'Bug', state: 'closed', state_reason: 'completed' },
    });
    const cards = new LinkCards(fetch as never);
    expect(await cards.card('https://github.com/a/b/pull/1')).toMatchObject({ state: { text: 'Merged' }, by: 'a/b pull request #1' });
    expect(await cards.card('https://github.com/a/b/issues/2')).toMatchObject({ state: { text: 'Closed', tone: 'done' }, by: 'a/b issue #2' });
  });
});
