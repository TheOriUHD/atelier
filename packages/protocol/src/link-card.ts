/**
 * Links to pages of well-known sites: which page an address is (a GitHub repository, a YouTube video, a Wikipedia
 * article …), read from the address alone, and the card the backend makes of it (`links.card`) from the site's own
 * public API. Only these sites are ever asked, with the id in the address: a link can't make Atelier call any other.
 */
import { z } from 'zod';

export const LINK_SITES = ['github', 'npm', 'pypi', 'huggingface', 'youtube', 'wikipedia', 'stackoverflow', 'arxiv', 'hackernews', 'steam', 'appstore'] as const;
export type LinkSite = (typeof LINK_SITES)[number];

export interface LinkTarget {
  site: LinkSite;
  kind: 'repo' | 'issue' | 'user' | 'package' | 'model' | 'dataset' | 'space' | 'video' | 'article' | 'question' | 'paper' | 'story' | 'game' | 'app';
  /** What the site's API is asked for: "owner/repo", "owner/repo#12", a package, a video's id. */
  id: string;
  /** Which edition: Wikipedia's language, the App Store's country. */
  region?: string;
  /** What a small chip calls it. */
  name: string;
}

const NAME = /^[\w.-]{1,100}$/;
/** First path parts on github.com that are pages of GitHub itself, not people. */
const GITHUB_PAGES = new Set(['about', 'apps', 'collections', 'contact', 'customer-stories', 'enterprise', 'explore', 'features', 'issues', 'join', 'login', 'marketplace', 'new', 'notifications', 'orgs', 'pricing', 'pulls', 'readme', 'search', 'security', 'settings', 'site', 'sponsors', 'team', 'topics', 'trending']);
const HF_PAGES = new Set(['blog', 'chat', 'collections', 'docs', 'enterprise', 'join', 'learn', 'login', 'models', 'papers', 'posts', 'pricing', 'settings', 'tasks']);

/** The page of a known site an address is, or null. */
export function linkTarget(href: string | undefined): LinkTarget | null {
  const url = href && href.length <= 2_000 ? URL.parse(href) : null;
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.port || url.username) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  let path: string[];
  try {
    path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [a = '', b = '', c = '', d = ''] = path;

  if (host === 'github.com') {
    if (!NAME.test(a) || GITHUB_PAGES.has(a.toLowerCase())) return null;
    if (!b) return { site: 'github', kind: 'user', id: a, name: a };
    const repo = b.replace(/\.git$/, '');
    if (!NAME.test(repo) || /^\.+$/.test(repo)) return null;
    if ((c === 'issues' || c === 'pull') && /^\d{1,9}$/.test(d)) return { site: 'github', kind: 'issue', id: `${a}/${repo}#${d}`, name: `${repo} #${d}` };
    return { site: 'github', kind: 'repo', id: `${a}/${repo}`, name: repo };
  }
  if (host === 'npmjs.com' && a === 'package') {
    const id = b.startsWith('@') ? `${b}/${c}` : b;
    return /^(?:@[\w.-]{1,100}\/)?[\w.-]{1,100}$/.test(id) ? { site: 'npm', kind: 'package', id, name: id } : null;
  }
  if (host === 'pypi.org' && a === 'project' && NAME.test(b)) return { site: 'pypi', kind: 'package', id: b, name: b };
  if (host === 'huggingface.co') {
    const kind = a === 'datasets' ? 'dataset' : a === 'spaces' ? 'space' : 'model';
    const [owner, name] = kind === 'model' ? [a, b] : [b, c];
    if (!owner || !name || !NAME.test(owner) || !NAME.test(name) || HF_PAGES.has(owner)) return null;
    return { site: 'huggingface', kind, id: `${owner}/${name}`, name };
  }
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    const id = host === 'youtu.be' ? a : a === 'watch' ? (url.searchParams.get('v') ?? '') : a === 'shorts' || a === 'live' || a === 'embed' ? b : '';
    return /^[\w-]{11}$/.test(id) ? { site: 'youtube', kind: 'video', id, name: 'YouTube' } : null;
  }
  const wiki = /^([a-z]{2,3}(?:-[a-z]{2,8})?)(?:\.m)?\.wikipedia\.org$/.exec(host);
  if (wiki && a === 'wiki' && b) {
    const id = path.slice(1).join('/');
    if (id.length > 200 || /^[A-Z][a-z]+:/.test(id)) return null;
    return { site: 'wikipedia', kind: 'article', id, region: wiki[1]!, name: id.replace(/_/g, ' ') };
  }
  if (host === 'stackoverflow.com' && (a === 'questions' || a === 'q') && /^\d{1,12}$/.test(b)) return { site: 'stackoverflow', kind: 'question', id: b, name: 'Stack Overflow' };
  if (host === 'arxiv.org' && (a === 'abs' || a === 'pdf' || a === 'html')) {
    const id = /^(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/.exec(b)?.[1];
    return id ? { site: 'arxiv', kind: 'paper', id, name: `arXiv ${id}` } : null;
  }
  if (host === 'news.ycombinator.com' && a === 'item') {
    const id = url.searchParams.get('id') ?? '';
    return /^\d{1,12}$/.test(id) ? { site: 'hackernews', kind: 'story', id, name: 'Hacker News' } : null;
  }
  if (host === 'store.steampowered.com' && a === 'app' && /^\d{1,10}$/.test(b)) return { site: 'steam', kind: 'game', id: b, name: c ? c.replace(/_+/g, ' ').trim() : 'Steam' };
  if (host === 'apps.apple.com') {
    const id = /^id(\d{1,12})$/.exec(path.at(-1) ?? '')?.[1];
    return id ? { site: 'appstore', kind: 'app', id, region: /^[a-z]{2}$/.test(a) ? a : 'us', name: 'App Store' } : null;
  }
  return null;
}

/** Small words a link's text completes: "available on [GitHub](…)", "laut [Heise](…)". */
const LEADS_IN = new Set(
  ('a an the this that its their his her our your my on at in by from via see to of per and or with using for into like through under as is are called named visit check both ' +
    'auf bei beim von vom im in ins am an aus über laut siehe und oder mit für zu zum zur nach per wie der die das den dem des ein eine einem einen einer ist sind heißt ' +
    'sur dans chez par selon voir et ou avec le la les du de des un une en el los las y o con según ver por para nel nella su da e il lo gli').split(' '),
);

/**
 * Whether a link reads as a word of its sentence ("is on [GitHub](…).") rather than as a source after a claim
 * ("… sold out. [IGN](…)"): such a link stays text, because a chip in its place tears the sentence. `before` and `after`
 * are the text around it in its paragraph.
 */
export function linkIsWord(before: string, after: string): boolean {
  const lead = before.trimEnd();
  const goesOn = /^\s*(?:['’]s\b|\p{Ll})/u.test(after);
  // At the start of a line or a sentence it is the sentence's first word, if a sentence follows ("… and [CNBC](…)" is a
  // second source).
  if (!lead || /[.!?:;…]["”’)]*$/u.test(lead)) return goesOn && !/^\s*(?:and|or|und|oder|et|ou|y|e)\s/.test(after);
  if (/[,–—]$/.test(lead)) return goesOn;
  const last = /([\p{L}\p{N}'’-]+)$/u.exec(lead)?.[1]?.toLowerCase();
  return !!last && (LEADS_IN.has(last) || /['’]s$/.test(last));
}

export const LINK_FACTS = ['star', 'fork', 'issue', 'language', 'license', 'updated', 'download', 'like', 'view', 'answer', 'comment', 'score', 'person', 'price', 'version', 'tag'] as const;
export type LinkFact = (typeof LINK_FACTS)[number];

export const LinkCard = z.object({
  site: z.enum(LINK_SITES),
  title: z.string(),
  /** Who made it: an owner, a channel, the first author. */
  by: z.string().optional(),
  text: z.string().optional(),
  /** What it is right now, when that matters: "Archived", "Open", "Merged". */
  state: z.object({ text: z.string(), tone: z.enum(['good', 'done', 'bad', 'muted']) }).optional(),
  /** The page's own picture as a data URL, so that showing a card never makes a window call another site. */
  picture: z.object({ src: z.string(), shape: z.enum(['avatar', 'icon', 'wide']) }).optional(),
  facts: z.array(z.object({ kind: z.enum(LINK_FACTS), text: z.string() })),
});
export type LinkCard = z.infer<typeof LinkCard>;
