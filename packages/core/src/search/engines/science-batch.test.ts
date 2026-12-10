import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Fetcher, SearchRequest } from '../types.ts';
import { arxiv, parseArxiv } from './arxiv.ts';
import { crossref, parseCrossref } from './crossref.ts';
import { parseDoaj } from './doaj.ts';
import { europePmc, parseEuropePmc } from './europe-pmc.ts';
import { internetArchive, parseInternetArchive } from './internet-archive.ts';
import { parseNominatim } from './nominatim.ts';
import { invertedAbstract, parseOpenAlex } from './openalex.ts';
import { parseOpenLibrary } from './open-library.ts';
import { parsePubMed, parsePubMedIds, pubmed } from './pubmed.ts';
import { dayIso, sinceDay } from './science-shared.ts';
import { parseSemanticScholar, semanticScholar } from './semantic-scholar.ts';
import { parseWikidata, wikidata } from './wikidata.ts';
import { parseWikimediaCommons } from './wikimedia-commons.ts';
import { parseWikiquote } from './wikiquote.ts';
import { parseWikivoyage } from './wikivoyage.ts';
import { parseWiktionary } from './wiktionary.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', '__fixtures__', name), 'utf8');
const signal = new AbortController().signal;
const req = (query: string, extra: Partial<SearchRequest> = {}): SearchRequest => ({
  query,
  allowed: [],
  blocked: [],
  ...extra,
});

/** A fetch that answers every request with one status and body, and remembers the URLs it was asked for. */
function fake(status: number, body: string): Fetcher & { urls: string[] } {
  const urls: string[] = [];
  const fn: Fetcher = async (url) => {
    urls.push(url);
    return new Response(body, { status });
  };
  return Object.assign(fn, { urls });
}

describe('science engines', () => {
  it('reads arXiv (Atom)', () => {
    const { results } = parseArxiv(fixture('arxiv.xml'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: 'CRISPR-GPT for Agentic Automation of Gene-editing Experiments',
      url: 'https://arxiv.org/abs/2404.18021v2',
      source: 'arXiv',
      published: '2024-04-27T22:59:17.000Z',
    });
    expect(results[0]!.snippet).toMatch(/^Yuanhao Qu, Kaixuan Huang, Ming Yin et al\. arXiv cs\.AI\. The introduction/);
  });

  it('reads PubMed (esearch ids, esummary records)', () => {
    expect(parsePubMedIds(fixture('pubmed-search.json')).ids).toEqual(['33449100', '30835493', '31727474']);
    const { results } = parsePubMed(fixture('pubmed.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: 'CRISPR base editing applications for identifying cancer-driving mutations.',
      url: 'https://pubmed.ncbi.nlm.nih.gov/33449100/',
      source: 'Biochemical Society transactions',
      published: '2021-02-26T00:00:00.000Z',
    });
    expect(results[0]!.snippet).toContain('DOI 10.1042/BST20200550');
  });

  // Unverified: the keyless pool answered 429 to all three live requests, so this fixture is built from the documented shape.
  it('reads Semantic Scholar (unverified fixture) and its 429 body as a block', () => {
    const { results } = parseSemanticScholar(fixture('semantic-scholar.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ source: 'Nature', published: '2016-04-20T00:00:00.000Z' });
    expect(results[0]!.snippet).toContain('4500 citations');
    expect(results[1]).toMatchObject({ source: 'Semantic Scholar', published: '2024-01-01T00:00:00.000Z' });
    expect(parseSemanticScholar(fixture('semantic-scholar-429.json')).blocked).toBeTruthy();
  });

  it('reads Crossref', () => {
    const { results } = parseCrossref(fixture('crossref.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      url: 'https://doi.org/10.3791/20970',
      source: 'Journal of Visualized Experiments',
      published: '2026-09-03T00:00:00.000Z',
    });
    expect(results[0]!.title).toContain('CRISPR-Mediated Base Editing');
  });

  it('reads OpenAlex and puts its abstracts back in order', () => {
    expect(invertedAbstract({ editing: [1], Base: [0], works: [2] })).toBe('Base editing works');
    const { results } = parseOpenAlex(fixture('openalex.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: 'Web-based design and analysis tools for CRISPR base editing',
      url: 'https://doi.org/10.1186/s12859-018-2585-4',
      source: 'BMC Bioinformatics',
      published: '2018-12-01T00:00:00.000Z',
    });
    expect(results[0]!.snippet).toContain('BACKGROUND: As a result of its simplicity');
  });

  it('reads Europe PMC', () => {
    const { results } = parseEuropePmc(fixture('europe-pmc.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      url: 'https://europepmc.org/article/MED/42994815',
      source: 'Nature',
      published: '2026-11-06T00:00:00.000Z',
    });
    expect(results[0]!.snippet).toMatch(/^Mizoguchi T, DeNizio JE, Chadwick AC et al\. Nature, 2026\./);
    expect(results[2]!.url).toBe('https://europepmc.org/article/PMC/PMC13791215');
  });

  it('reads DOAJ', () => {
    const { results } = parseDoaj(fixture('doaj.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      url: 'https://www.mdpi.com/2227-9059/14/10/2234',
      source: 'Biomedicines',
      published: '2026-10-01T00:00:00.000Z',
    });
    expect(results[2]!.title).not.toMatch(/<i>/);
  });
});

describe('reference engines', () => {
  it('reads Wikidata', () => {
    const { results } = parseWikidata(fixture('wikidata.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: 'Marie Curie',
      url: 'https://www.wikidata.org/wiki/Q7186',
      source: 'Wikidata',
    });
    expect(results[0]!.snippet).toContain('physicist and chemist');
  });

  it('reads Wiktionary, Wikivoyage and Wikiquote with plain-text snippets', () => {
    const w = parseWiktionary(fixture('wiktionary.json')).results;
    expect(w).toHaveLength(3);
    expect(w[0]).toMatchObject({
      title: 'serendipity',
      url: 'https://en.wiktionary.org/wiki/serendipity',
      source: 'Wiktionary',
    });
    const v = parseWikivoyage(fixture('wikivoyage.json')).results;
    expect(v[0]).toMatchObject({ title: 'Kyoto', url: 'https://en.wikivoyage.org/wiki/Kyoto' });
    const q = parseWikiquote(fixture('wikiquote.json')).results;
    expect(q[0]).toMatchObject({ title: 'Albert Einstein', url: 'https://en.wikiquote.org/wiki/Albert_Einstein' });
    for (const r of [...w, ...v, ...q]) expect(r.snippet).not.toMatch(/[<>]|&quot;|&amp;/);
  });

  it('reads Wikimedia Commons files', () => {
    const { results } = parseWikimediaCommons(fixture('wikimedia-commons.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: 'Matterhorn Riffelsee 2005-06-11.jpg',
      url: 'https://commons.wikimedia.org/wiki/File:Matterhorn_Riffelsee_2005-06-11.jpg',
      published: '2005-06-11T00:00:00.000Z',
    });
    expect(results[0]!.snippet).toContain('Walliser Alps, East side');
    expect(results[0]!.snippet).toContain('CC BY-SA 3.0');
  });

  it('reads Nominatim places as OpenStreetMap links', () => {
    const { results } = parseNominatim(fixture('nominatim.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: 'Brandenburger Tor',
      url: 'https://www.openstreetmap.org/way/518071791',
      source: 'OpenStreetMap',
    });
    expect(results[0]!.snippet).toContain('Pariser Platz');
  });

  it('reads Open Library', () => {
    const { results } = parseOpenLibrary(fixture('open-library.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: 'Dune',
      url: 'https://openlibrary.org/works/OL893414W',
      published: '1965-01-01T00:00:00.000Z',
    });
    expect(results[0]!.snippet).toMatch(/^Frank Herbert\. first published 1965\. 155 editions/);
  });

  it('reads the Internet Archive, dates before 1970 included', () => {
    const { results } = parseInternetArchive(fixture('internet-archive.json'));
    expect(results).toHaveLength(3);
    expect(results[1]).toMatchObject({
      title: 'APOLLO 11 16MM ONBOARD FILM',
      url: 'https://archive.org/details/Apollo1116mmOnboardFilm',
      published: '1969-01-01T00:00:00.000Z',
    });
    expect(results[2]!.published).toBeUndefined();
  });
});

describe('engine requests', () => {
  it('turns 403 and 429 into blocks', async () => {
    expect(
      await semanticScholar().search(req('crispr'), fake(429, fixture('semantic-scholar-429.json')), signal),
    ).toMatchObject({ outcome: 'blocked' });
    expect(await wikidata().search(req('curie'), fake(403, ''), signal)).toMatchObject({ outcome: 'blocked' });
    expect(await crossref().search(req('crispr'), fake(500, ''), signal)).toMatchObject({ outcome: 'error' });
  });

  it('passes freshness on as each API reads it', async () => {
    const now = sinceDay('week')!;
    const a = fake(200, fixture('arxiv.xml'));
    expect(await arxiv().search(req('crispr base editing', { freshness: 'week' }), a, signal)).toMatchObject({
      outcome: 'ok',
    });
    expect(new URL(a.urls[0]!).searchParams.get('search_query')).toBe(
      `all:crispr AND all:base AND all:editing AND submittedDate:[${now.replace(/-/g, '')}0000 TO 299912312359]`,
    );
    const c = fake(200, fixture('crossref.json'));
    await crossref().search(req('crispr', { freshness: 'week' }), c, signal);
    expect(new URL(c.urls[0]!).searchParams.get('filter')).toBe(`from-pub-date:${now}`);
    const e = fake(200, fixture('europe-pmc.json'));
    await europePmc().search(req('crispr', { freshness: 'week' }), e, signal);
    expect(new URL(e.urls[0]!).searchParams.get('query')).toBe(`(crispr) AND FIRST_PDATE:[${now} TO 3000-01-01]`);
  });

  it('asks PubMed for ids, then for their records', async () => {
    const bodies = [fixture('pubmed-search.json'), fixture('pubmed.json')];
    const urls: string[] = [];
    const fetch: Fetcher = async (url) => {
      urls.push(url);
      return new Response(bodies.shift()!, { status: 200 });
    };
    const got = await pubmed().search(req('crispr base editing', { freshness: 'month' }), fetch, signal);
    expect(got).toMatchObject({ outcome: 'ok' });
    expect(new URL(urls[0]!).searchParams.get('reldate')).toBe('31');
    expect(new URL(urls[1]!).searchParams.get('id')).toBe('33449100,30835493,31727474');
  });

  it('keeps only Internet Archive items about the query', async () => {
    const got = await internetArchive().search(
      req('apollo onboard film lunar'),
      fake(200, fixture('internet-archive.json')),
      signal,
    );
    expect(got.outcome === 'ok' && got.results.map((r) => r.title)).toEqual(['APOLLO 11 16MM ONBOARD FILM']);
  });

  it('reads day-first dates without a time zone shift', () => {
    expect(dayIso('2021/02/26 00:00')).toBe('2021-02-26T00:00:00.000Z');
    expect(dayIso('1940-01-01T00:00:00Z')).toBe('1940-01-01T00:00:00.000Z');
    expect(dayIso('n.d.')).toBeUndefined();
  });
});
