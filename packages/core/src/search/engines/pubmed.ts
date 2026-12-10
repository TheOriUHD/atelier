/**
 * PubMed through NCBI's E-utilities (keyless: about three requests a second per address). A search is two requests:
 * esearch for the ids, esummary for their records.
 */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { FRESHNESS_DAYS, clean } from '../text.ts';
import { apiGet, authorLine, dayIso, joinParts, json, outcome } from './science-shared.ts';

interface SearchBody {
  esearchresult?: { idlist?: string[]; ERROR?: string };
  error?: string;
}

interface SummaryBody {
  result?: { uids?: string[] } & Record<string, unknown>;
  error?: string;
}

interface Summary {
  uid?: string;
  title?: string;
  pubdate?: string;
  sortpubdate?: string;
  fulljournalname?: string;
  source?: string;
  authors?: { name?: string }[];
  pubtype?: string[];
  articleids?: { idtype?: string; value?: string }[];
}

export function parsePubMedIds(body: string): { ids: string[]; blocked?: string } {
  const data = json<SearchBody>(body);
  if (data?.error && /rate limit/i.test(data.error))
    return { ids: [], blocked: 'PubMed asked for a pause (its rate limit)' };
  return { ids: (data?.esearchresult?.idlist ?? []).filter((id) => /^\d+$/.test(id)) };
}

export function parsePubMed(body: string): Parsed {
  const data = json<SummaryBody>(body);
  if (data?.error && /rate limit/i.test(data.error))
    return { results: [], blocked: 'PubMed asked for a pause (its rate limit)' };
  const result = data?.result;
  const results = (result?.uids ?? []).flatMap((uid): SearchResult[] => {
    const item = result?.[uid] as Summary | undefined;
    if (!item?.title) return [];
    const doi = item.articleids?.find((a) => a.idtype === 'doi')?.value;
    const published = dayIso(item.sortpubdate);
    return [
      {
        title: clean(item.title, 200),
        url: `https://pubmed.ncbi.nlm.nih.gov/${uid}/`,
        snippet: clean(
          joinParts(
            authorLine((item.authors ?? []).map((a) => a.name)),
            [item.fulljournalname || item.source, item.pubdate].filter(Boolean).join(', '),
            item.pubtype?.slice(0, 2).join(', '),
            doi ? `DOI ${doi}` : '',
          ),
          500,
        ),
        source: item.fulljournalname || item.source || 'PubMed',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function pubmed(endpoint = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'): Engine {
  return {
    id: 'pubmed',
    name: 'PubMed',
    family: 'ncbi',
    // Three a second without a key, and a search takes two.
    gapMs: 700,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const base = endpoint.endsWith('/') ? endpoint : `${endpoint}/`;
      const find = new URL('esearch.fcgi', base);
      for (const [k, v] of Object.entries({
        db: 'pubmed',
        term: req.query,
        retmax: '8',
        retmode: 'json',
        sort: 'relevance',
      }))
        find.searchParams.set(k, v);
      if (req.freshness) {
        find.searchParams.set('reldate', String(FRESHNESS_DAYS[req.freshness]));
        find.searchParams.set('datetype', 'pdat');
      }
      const ids = await apiGet(fetch, find.href, 'PubMed', signal);
      if ('failed' in ids) return ids.failed;
      const found = parsePubMedIds(ids.body);
      if (found.blocked) return { outcome: 'blocked', reason: found.blocked };
      if (!found.ids.length) return { outcome: 'empty' };
      await new Promise((resolve) => setTimeout(resolve, 350));
      const summary = new URL('esummary.fcgi', base);
      for (const [k, v] of Object.entries({ db: 'pubmed', id: found.ids.join(','), retmode: 'json' }))
        summary.searchParams.set(k, v);
      const got = await apiGet(fetch, summary.href, 'PubMed', signal);
      if ('failed' in got) return got.failed;
      return outcome(parsePubMed(got.body));
    },
  };
}
