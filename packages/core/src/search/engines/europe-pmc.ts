/** Europe PMC's REST search (keyless): PubMed, PMC full texts and preprints (bioRxiv, medRxiv) in one index, with abstracts. */
import type { Engine, Parsed, SearchRequest, SearchResult } from '../types.ts';
import { clean } from '../text.ts';
import { apiGet, dayIso, joinParts, json, outcome, plain, sinceDay } from './science-shared.ts';

interface Body {
  resultList?: {
    result?: {
      id?: string;
      source?: string;
      pmid?: string;
      pmcid?: string | null;
      doi?: string;
      title?: string;
      authorString?: string;
      journalTitle?: string | null;
      journalInfo?: { journal?: { title?: string } };
      bookOrReportDetails?: { publisher?: string };
      pubYear?: string;
      firstPublicationDate?: string;
      abstractText?: string;
      citedByCount?: number;
      pubTypeList?: { pubType?: string[] };
    }[];
  };
}

/** The page for a record: PubMed for MEDLINE, Europe PMC's own for the rest (PPR is a preprint). */
function link(r: { source?: string; id?: string; pmid?: string; pmcid?: string | null; doi?: string }): string {
  if (r.pmcid) return `https://europepmc.org/article/PMC/${r.pmcid}`;
  if (r.source && r.id) return `https://europepmc.org/article/${r.source}/${r.id}`;
  return r.doi ? `https://doi.org/${r.doi}` : `https://europepmc.org/search?query=${encodeURIComponent(r.pmid ?? '')}`;
}

export function parseEuropePmc(body: string): Parsed {
  const data = json<Body>(body);
  const results = (data?.resultList?.result ?? []).flatMap((r): SearchResult[] => {
    if (!r.title || !r.id) return [];
    const journal =
      r.journalInfo?.journal?.title ||
      r.journalTitle ||
      r.bookOrReportDetails?.publisher ||
      (r.source === 'PPR' ? 'Preprint' : undefined);
    const published = dayIso(r.firstPublicationDate);
    const authors = clean(r.authorString, 400).replace(/\.$/, '');
    const shortAuthors =
      authors.split(', ').length > 3 ? `${authors.split(', ').slice(0, 3).join(', ')} et al.` : authors;
    return [
      {
        title: plain(r.title, 200),
        url: link(r),
        snippet: clean(
          joinParts(
            shortAuthors,
            [journal, r.pubYear].filter(Boolean).join(', '),
            r.citedByCount ? `${r.citedByCount} citations` : '',
            plain(r.abstractText, 400),
          ),
          500,
        ),
        source: journal || 'Europe PMC',
        ...(published ? { published } : {}),
      },
    ];
  });
  return { results };
}

export function europePmc(endpoint = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'): Engine {
  return {
    id: 'europe-pmc',
    name: 'Europe PMC',
    family: 'europe-pmc',
    gapMs: 500,
    kind: 'api',
    async search(req: SearchRequest, fetch, signal) {
      const since = sinceDay(req.freshness);
      const query = since ? `(${req.query}) AND FIRST_PDATE:[${since} TO 3000-01-01]` : req.query;
      const url = new URL(endpoint);
      for (const [k, v] of Object.entries({ query, format: 'json', pageSize: '8', resultType: 'core' }))
        url.searchParams.set(k, v);
      const got = await apiGet(fetch, url.href, 'Europe PMC', signal);
      if ('failed' in got) return got.failed;
      return outcome(parseEuropePmc(got.body));
    },
  };
}
