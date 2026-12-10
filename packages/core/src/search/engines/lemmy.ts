/**
 * Lemmy, the federated link aggregator, through an instance's public search API (lemmy.ml by default). One instance
 * searches what it has federated from the others; results link to the post or comment on its home instance. Posts and
 * comments are two engines on one backend. Lemmy's search has no date window, so the newest come first and older
 * ones are dropped here.
 */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean, hostOf, isoDate } from '../text.ts';
import { newsEngine, plainMarkdown, readJson } from './news-shared.ts';

interface Community {
  name?: string;
  title?: string;
  actor_id?: string;
}
interface Counts {
  score?: number;
  upvotes?: number;
  downvotes?: number;
  comments?: number;
  child_count?: number;
}
interface Body {
  posts?: { post?: { name?: string; body?: string; url?: string; ap_id?: string; published?: string; removed?: boolean; deleted?: boolean; nsfw?: boolean }; community?: Community; counts?: Counts }[];
  comments?: { comment?: { content?: string; ap_id?: string; published?: string; removed?: boolean; deleted?: boolean }; post?: { name?: string }; community?: Community; counts?: Counts }[];
  error?: string;
}

function source(community: Community | undefined): string {
  if (!community?.name) return 'Lemmy';
  const host = community.actor_id ? hostOf(community.actor_id) : '';
  return `Lemmy, c/${community.name}${host ? `@${host}` : ''}`;
}

function parse(body: string): Body | { blocked: string } {
  const json = readJson<Body>(body);
  if (json?.error === 'rate_limit_error') return { blocked: 'Lemmy asked for a pause' };
  return json ?? {};
}

export function parseLemmyPosts(body: string): Parsed {
  const json = parse(body);
  if ('blocked' in json) return { results: [], blocked: json.blocked };
  const results = (json.posts ?? []).flatMap(({ post, community, counts }): SearchResult[] => {
    if (!post?.name || !post.ap_id || post.removed || post.deleted || post.nsfw) return [];
    const published = isoDate(post.published);
    const comments = counts?.comments ?? 0;
    const link = post.url && /^https?:\/\//.test(post.url) ? ` Link: ${post.url}.` : '';
    return [
      {
        title: clean(post.name, 200),
        url: post.ap_id,
        snippet: clean(`Score ${counts?.score ?? 0}, ${comments} comment${comments === 1 ? '' : 's'}.${link} ${plainMarkdown(post.body, 380)}`, 500),
        source: source(community),
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function parseLemmyComments(body: string): Parsed {
  const json = parse(body);
  if ('blocked' in json) return { results: [], blocked: json.blocked };
  const results = (json.comments ?? []).flatMap(({ comment, post, community, counts }): SearchResult[] => {
    if (!comment?.content || !comment.ap_id || comment.removed || comment.deleted) return [];
    const published = isoDate(comment.published);
    return [
      {
        title: clean(`Comment on: ${post?.name ?? 'a Lemmy post'}`, 200),
        url: comment.ap_id,
        snippet: clean(`Score ${counts?.score ?? 0}. ${plainMarkdown(comment.content, 440)}`, 500),
        source: source(community),
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

function lemmyEngine(id: string, name: string, type: 'Posts' | 'Comments', parse: (body: string) => Parsed, base: string): Engine {
  return newsEngine({
    id,
    name,
    family: 'lemmy',
    gapMs: 1_500,
    kind: 'api',
    filterFreshness: true,
    request(req: SearchRequest) {
      const url = new URL('api/v3/search', base.endsWith('/') ? base : `${base}/`);
      url.searchParams.set('q', req.query);
      url.searchParams.set('type_', type);
      url.searchParams.set('listing_type', 'All');
      url.searchParams.set('limit', '10');
      // A window asked for: newest first, and the filter drops what is older.
      if (req.freshness) url.searchParams.set('sort', 'New');
      return { url: url.href };
    },
    parse,
  });
}

export function lemmyPosts(endpoint = 'https://lemmy.ml/'): Engine {
  return lemmyEngine('lemmy-posts', 'Lemmy posts', 'Posts', parseLemmyPosts, endpoint);
}

export function lemmyComments(endpoint = 'https://lemmy.ml/'): Engine {
  return lemmyEngine('lemmy-comments', 'Lemmy comments', 'Comments', parseLemmyComments, endpoint);
}
