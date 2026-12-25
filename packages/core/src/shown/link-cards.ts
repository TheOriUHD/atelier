/**
 * The cards of links to well-known sites (protocol/link-card.ts): each site's official, keyless API, asked when a person
 * points at a link and kept for an hour. Failures are kept for a short while too, so a site that limits Atelier is left
 * alone. Pictures come along as data URLs, from the sites' own picture hosts only.
 */
import { linkTarget, type LinkCard, type LinkFact, type LinkTarget } from '@atelier/protocol';
import { API_UA, plain } from '../search/engines/science-shared.ts';
import { decodeEntities } from '../search/text.ts';
import type { Fetcher } from '../search/types.ts';
import { readCapped } from '../tools/web-fetch.ts';

const KEEP_MS = 60 * 60_000;
const KEEP_FAILED_MS = 5 * 60_000;
const MAX_CARDS = 400;
const TIMEOUT_MS = 8_000;
/** PyPI lists every file of every release: 4 MB for numpy. */
const MAX_BODY = 8 * 1024 * 1024;
const MAX_PICTURE = 400 * 1024;
const PICTURE_HOST = /^(?:avatars\.githubusercontent\.com|i\.ytimg\.com|(?:upload|thumb)\.wikimedia\.org|[\w.-]+\.steamstatic\.com|[\w-]+\.mzstatic\.com)$/;

type Picture = { url: string | undefined; shape: NonNullable<LinkCard['picture']>['shape'] };
type Draft = Omit<LinkCard, 'site' | 'facts' | 'picture'> & { facts: [LinkFact, string | null | undefined | false][]; picture?: Picture };

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const count = (n: number | undefined | null) => (typeof n === 'number' && Number.isFinite(n) ? compact.format(n).toLowerCase().replace(/([mb])$/, (u) => u.toUpperCase()) : null);
const of = (n: number | undefined | null, one: string, many = `${one}s`) => (typeof n === 'number' ? `${count(n)} ${n === 1 ? one : many}` : null);
const month = (at: string | number | undefined | null) => {
  const date = at == null ? null : new Date(at);
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : null;
};
const short = (text: string | undefined | null, max = 220) => plain(text, max) || undefined;

export class LinkCards {
  private readonly kept = new Map<string, { until: number; card: Promise<LinkCard | null> }>();

  constructor(
    private readonly fetch: Fetcher,
    private readonly now: () => number = Date.now,
  ) {}

  card(url: string): Promise<LinkCard | null> {
    const target = linkTarget(url);
    if (!target) return Promise.resolve(null);
    const key = `${target.site} ${target.kind} ${target.region ?? ''} ${target.id}`;
    const known = this.kept.get(key);
    if (known && known.until > this.now()) return known.card;
    const entry = { until: this.now() + KEEP_MS, card: this.make(target).catch(() => null) };
    void entry.card.then((card) => {
      if (!card) entry.until = this.now() + KEEP_FAILED_MS;
    });
    this.kept.delete(key);
    this.kept.set(key, entry);
    if (this.kept.size > MAX_CARDS) this.kept.delete(this.kept.keys().next().value!);
    return entry.card;
  }

  private async make(target: LinkTarget): Promise<LinkCard | null> {
    const draft = await this.ask(target);
    if (!draft?.title) return null;
    const src = draft.picture?.url ? await this.picture(draft.picture.url).catch(() => null) : null;
    const { picture, facts, ...rest } = draft;
    return {
      site: target.site,
      ...rest,
      ...(src && picture ? { picture: { src, shape: picture.shape } } : {}),
      facts: facts.flatMap(([kind, text]) => (text ? [{ kind, text }] : [])),
    };
  }

  private async text(url: string, accept = 'application/json'): Promise<string> {
    const res = await this.fetch(url, { headers: { 'User-Agent': API_UA, Accept: accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${new URL(url).hostname} answered HTTP ${res.status}`);
    const bytes = await readCapped(res, MAX_BODY);
    if (!bytes) throw new Error('The answer is too large.');
    return new TextDecoder().decode(bytes);
  }

  private async json<T>(url: string): Promise<T> {
    return JSON.parse(await this.text(url)) as T;
  }

  private async picture(address: string): Promise<string | null> {
    const url = URL.parse(address);
    if (url?.protocol !== 'https:' || !PICTURE_HOST.test(url.hostname)) return null;
    const res = await this.fetch(url.href, { headers: { 'User-Agent': API_UA, Accept: 'image/*' }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    const mime = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!res.ok || !/^image\/(?:png|jpeg|webp|gif)$/.test(mime)) return null;
    const bytes = await readCapped(res, MAX_PICTURE);
    return bytes?.byteLength ? `data:${mime};base64,${Buffer.from(bytes).toString('base64')}` : null;
  }

  private ask(target: LinkTarget): Promise<Draft | null> {
    switch (target.site) {
      case 'github':
        return target.kind === 'repo' ? this.repo(target.id) : target.kind === 'issue' ? this.issue(target.id) : this.person(target.id);
      case 'npm':
        return this.npm(target.id);
      case 'pypi':
        return this.pypi(target.id);
      case 'huggingface':
        return this.huggingFace(target);
      case 'youtube':
        return this.youtube(target.id);
      case 'wikipedia':
        return this.wikipedia(target.id, target.region!);
      case 'stackoverflow':
        return this.question(target.id);
      case 'arxiv':
        return this.paper(target.id);
      case 'hackernews':
        return this.story(target.id);
      case 'steam':
        return this.steam(target.id);
      case 'appstore':
        return this.app(target.id, target.region!);
    }
  }

  private async repo(id: string): Promise<Draft> {
    const r = await this.json<{ name: string; owner?: { login?: string; avatar_url?: string }; description?: string | null; stargazers_count?: number; forks_count?: number; language?: string | null; license?: { spdx_id?: string | null } | null; pushed_at?: string; archived?: boolean }>(`https://api.github.com/repos/${id}`);
    const license = r.license?.spdx_id;
    const pushed = month(r.pushed_at);
    return {
      title: r.name,
      by: r.owner?.login,
      text: short(r.description),
      ...(r.archived ? { state: { text: 'Archived', tone: 'muted' as const } } : {}),
      picture: { url: small(r.owner?.avatar_url), shape: 'avatar' },
      facts: [['star', of(r.stargazers_count, 'star')], ['fork', of(r.forks_count, 'fork')], ['language', r.language], ['license', license && license !== 'NOASSERTION' && license], ['updated', pushed && `Updated ${pushed}`]],
    };
  }

  private async issue(id: string): Promise<Draft> {
    const [repo, number] = id.split('#') as [string, string];
    const r = await this.json<{ title: string; state?: string; state_reason?: string | null; draft?: boolean; user?: { login?: string; avatar_url?: string }; body?: string | null; comments?: number; created_at?: string; pull_request?: { merged_at?: string | null } }>(`https://api.github.com/repos/${repo}/issues/${number}`);
    const state = r.pull_request?.merged_at
      ? { text: 'Merged', tone: 'done' as const }
      : r.state === 'open'
        ? { text: r.draft ? 'Draft' : 'Open', tone: r.draft ? ('muted' as const) : ('good' as const) }
        : r.pull_request
          ? { text: 'Closed', tone: 'bad' as const }
          : { text: 'Closed', tone: r.state_reason === 'not_planned' ? ('muted' as const) : ('done' as const) };
    return {
      title: r.title,
      by: `${repo} ${r.pull_request ? 'pull request' : 'issue'} #${number}`,
      text: short(r.body?.replace(/<!--[\s\S]*?-->/g, '').replace(/^#+ .*$/gm, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`>]/g, '')),
      state,
      picture: { url: small(r.user?.avatar_url), shape: 'avatar' },
      facts: [['person', r.user?.login], ['comment', of(r.comments, 'comment')], ['updated', month(r.created_at)]],
    };
  }

  private async person(id: string): Promise<Draft> {
    const r = await this.json<{ login: string; name?: string | null; bio?: string | null; avatar_url?: string; public_repos?: number; followers?: number }>(`https://api.github.com/users/${id}`);
    return { title: r.name || r.login, by: r.login, text: short(r.bio), picture: { url: small(r.avatar_url), shape: 'avatar' }, facts: [['person', of(r.followers, 'follower')], ['tag', of(r.public_repos, 'repository', 'repositories')]] };
  }

  private async npm(id: string): Promise<Draft> {
    const [r, week] = await Promise.all([
      this.json<{ name: string; version?: string; description?: string; license?: string | { type?: string } }>(`https://registry.npmjs.org/${id.replace('/', '%2F')}/latest`),
      this.json<{ downloads?: number }>(`https://api.npmjs.org/downloads/point/last-week/${id}`).catch(() => null),
    ]);
    return { title: r.name, text: short(r.description), facts: [['version', r.version && `v${r.version}`], ['download', week?.downloads != null && `${count(week.downloads)} a week`], ['license', typeof r.license === 'string' ? r.license : r.license?.type]] };
  }

  private async pypi(id: string): Promise<Draft> {
    const { info, urls } = await this.json<{ info: { name: string; version?: string; summary?: string; license_expression?: string | null; license?: string | null; requires_python?: string | null }; urls?: { upload_time_iso_8601?: string }[] }>(`https://pypi.org/pypi/${id}/json`);
    const license = info.license_expression || info.license;
    const released = month(urls?.[0]?.upload_time_iso_8601);
    return { title: info.name, text: short(info.summary), facts: [['version', info.version && `v${info.version}`], ['language', info.requires_python && `Python ${info.requires_python.split(',')[0]}`], ['license', !!license && license.length <= 30 && license], ['updated', released && `Released ${released}`]] };
  }

  private async huggingFace({ id, kind }: LinkTarget): Promise<Draft> {
    const r = await this.json<{ id: string; downloads?: number; likes?: number; pipeline_tag?: string; sdk?: string; lastModified?: string }>(`https://huggingface.co/api/${kind}s/${id}`);
    const [owner, name] = id.split('/') as [string, string];
    const updated = month(r.lastModified);
    return { title: name, by: owner, facts: [['tag', r.pipeline_tag?.replace(/-/g, ' ') ?? (kind === 'dataset' ? 'dataset' : kind === 'space' ? 'space' : null)], ['download', r.downloads != null && `${count(r.downloads)} a month`], ['like', of(r.likes, 'like')], ['updated', updated && `Updated ${updated}`]] };
  }

  private async youtube(id: string): Promise<Draft> {
    const r = await this.json<{ title: string; author_name?: string }>(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
    return { title: r.title, by: r.author_name, picture: { url: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, shape: 'wide' }, facts: [] };
  }

  private async wikipedia(id: string, language: string): Promise<Draft> {
    const r = await this.json<{ title: string; description?: string; extract?: string; thumbnail?: { source?: string } }>(`https://${language}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(id.replace(/ /g, '_'))}`);
    return { title: r.title, by: r.description, text: short(r.extract, 260), picture: { url: r.thumbnail?.source, shape: 'icon' }, facts: [] };
  }

  private async question(id: string): Promise<Draft | null> {
    const { items } = await this.json<{ items?: { title: string; tags?: string[]; score?: number; view_count?: number; answer_count?: number; accepted_answer_id?: number; creation_date?: number }[] }>(`https://api.stackexchange.com/2.3/questions/${id}?site=stackoverflow`);
    const q = items?.[0];
    if (!q) return null;
    return {
      title: decodeEntities(q.title),
      ...(q.accepted_answer_id ? { state: { text: 'Answered', tone: 'good' as const } } : {}),
      facts: [['score', of(q.score, 'vote')], ['answer', of(q.answer_count, 'answer')], ['view', of(q.view_count, 'view')], ['tag', q.tags?.slice(0, 3).join(', ')], ['updated', month(q.creation_date && q.creation_date * 1000)]],
    };
  }

  private async paper(id: string): Promise<Draft | null> {
    const xml = await this.text(`https://export.arxiv.org/api/query?id_list=${id}`, 'application/atom+xml');
    const entry = /<entry>([\s\S]*?)<\/entry>/.exec(xml)?.[1];
    if (!entry) return null;
    const field = (name: string) => decodeEntities(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(entry)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    const authors = [...entry.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => decodeEntities(m[1]!));
    const out = month(field('published'));
    return { title: field('title'), by: authors.length > 2 ? `${authors[0]} and ${authors.length - 1} others` : authors.join(' and ') || undefined, text: short(field('summary')), facts: [['tag', /<category[^>]*term="([^"]+)"/.exec(entry)?.[1]], ['updated', out]] };
  }

  private async story(id: string): Promise<Draft | null> {
    const r = await this.json<{ title?: string; by?: string; score?: number; descendants?: number; time?: number; text?: string } | null>(`https://hacker-news.firebaseio.com/v0/item/${id}.json`);
    if (!r?.title) return null;
    return { title: r.title, by: r.by, text: short(r.text), facts: [['score', of(r.score, 'point')], ['comment', of(r.descendants, 'comment')], ['updated', month(r.time && r.time * 1000)]] };
  }

  private async steam(id: string): Promise<Draft | null> {
    const r = await this.json<Record<string, { success?: boolean; data?: { name: string; short_description?: string; developers?: string[]; header_image?: string; is_free?: boolean; price_overview?: { final_formatted?: string }; release_date?: { date?: string }; metacritic?: { score?: number }; genres?: { description?: string }[] } } | undefined>>(`https://store.steampowered.com/api/appdetails?appids=${id}&l=en`);
    const game = r[id]?.data;
    if (!game) return null;
    return {
      title: game.name,
      by: game.developers?.[0],
      text: short(decodeEntities(game.short_description ?? '')),
      picture: { url: game.header_image, shape: 'wide' },
      facts: [['price', game.is_free ? 'Free' : game.price_overview?.final_formatted], ['score', game.metacritic?.score != null && `Metacritic ${game.metacritic.score}`], ['tag', game.genres?.slice(0, 2).map((g) => g.description).join(', ')], ['updated', game.release_date?.date]],
    };
  }

  private async app(id: string, country: string): Promise<Draft | null> {
    const { results } = await this.json<{ results?: { trackName?: string; sellerName?: string; artistName?: string; description?: string; artworkUrl100?: string; averageUserRating?: number; userRatingCount?: number; formattedPrice?: string; primaryGenreName?: string }[] }>(`https://itunes.apple.com/lookup?id=${id}&country=${country}`);
    const a = results?.[0];
    if (!a?.trackName) return null;
    return {
      title: a.trackName,
      by: a.artistName ?? a.sellerName,
      text: short(a.description, 180),
      picture: { url: a.artworkUrl100, shape: 'icon' },
      facts: [['star', !!a.userRatingCount && a.averageUserRating != null && `${a.averageUserRating.toFixed(1)} (${count(a.userRatingCount)})`], ['price', a.formattedPrice], ['tag', a.primaryGenreName]],
    };
  }
}

/** GitHub serves an avatar in the size it is asked for. */
function small(avatar: string | undefined): string | undefined {
  const url = avatar ? URL.parse(avatar) : null;
  url?.searchParams.set('s', '96');
  return url?.href;
}
