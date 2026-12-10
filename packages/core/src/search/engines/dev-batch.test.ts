import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Fetcher, SearchRequest } from '../types.ts';
import { archWiki, parseArchWiki } from './arch-wiki.ts';
import { codeberg, parseCodeberg } from './codeberg.ts';
import { cratesIo, parseCrates } from './crates-io.ts';
import { parseMediaWiki, subject } from './dev-shared.ts';
import { parseDockerHub } from './docker-hub.ts';
import { parseGentooWiki } from './gentoo-wiki.ts';
import { gitLab, parseGitLab } from './gitlab.ts';
import { parseHex } from './hex.ts';
import { parseHuggingFace } from './hugging-face.ts';
import { metaCpan, parseMetaCpan } from './metacpan.ts';
import { parseMdn } from './mdn.ts';
import { npm, parseNpm } from './npm.ts';
import { parsePackagist } from './packagist.ts';
import { parseGoPackages } from './pkg-go-dev.ts';
import { parsePyPI, pypi } from './pypi.ts';
import { parseRubyGems } from './rubygems.ts';
import { parseSourceHut } from './sourcehut.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '..', '__fixtures__', name), 'utf8');
const signal = new AbortController().signal;
const req = (query: string): SearchRequest => ({ query, allowed: [], blocked: [] });
const answer = (status: number, body: string): { fetch: Fetcher; seen: { url: string; init: RequestInit }[] } => {
  const seen: { url: string; init: RequestInit }[] = [];
  return { seen, fetch: async (url, init) => (seen.push({ url, init }), new Response(body, { status })) };
};

describe('developer engines read their answers', () => {
  it('GitLab', () => {
    const { results } = parseGitLab(fixture('gitlab.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'xmpp-rs/tokio-xmpp', url: 'https://gitlab.com/xmpp-rs/tokio-xmpp', source: 'GitLab', published: expect.stringMatching(/^2019-/) });
    expect(results[0]!.snippet).toMatch(/Moved to .* \(6 stars, 4 forks, topics: rust, tokio, xmpp/);
  });

  it('Codeberg (unverified: hand-built, Codeberg answered 429)', () => {
    const { results } = parseCodeberg(fixture('codeberg.json'));
    expect(results.map((r) => r.title)).toEqual(['forgejo/forgejo', 'forgejo/runner', 'someone/forgejo-old']);
    expect(results[0]).toMatchObject({ url: 'https://codeberg.org/forgejo/forgejo', source: 'Codeberg', snippet: expect.stringContaining('3,100 stars, Go') });
    expect(results[2]!.snippet).toBe('(1 stars, updated 2023-01-01, archived, mirror)');
  });

  it('SourceHut', () => {
    const { results } = parseSourceHut(fixture('sourcehut.html'));
    expect(results).toHaveLength(3);
    expect(results[0]).toEqual({ title: '~undeadleech/catacomb', url: 'https://sr.ht/~undeadleech/catacomb/', snippet: 'Wayland Mobile Desktop Applications', source: 'SourceHut' });
  });

  it('npm', () => {
    const { results } = parseNpm(fixture('npm.json'));
    expect(results.map((r) => r.url)).toEqual(['https://www.npmjs.com/package/express', 'https://www.npmjs.com/package/@types/express', 'https://www.npmjs.com/package/swagger-ui-express']);
    expect(results[0]).toMatchObject({ source: 'npm', snippet: expect.stringMatching(/^Fast, unopinionated.*\(v5\.3\.0, [\d,]+ downloads a week/) });
  });

  it('PyPI results (unverified: hand-built) and its client challenge (live)', () => {
    const { results } = parsePyPI(fixture('pypi.html'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'requests', url: 'https://pypi.org/project/requests/', snippet: 'Python HTTP for Humans. (v2.33.1)', source: 'PyPI', published: '2026-11-02T14:00:00.000Z' });
    expect(parsePyPI(fixture('pypi-challenge.html'))).toEqual({ results: [], blocked: expect.stringContaining('challenge') });
  });

  it('crates.io', () => {
    const { results } = parseCrates(fixture('crates-io.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'tokio', url: 'https://crates.io/crates/tokio', source: 'crates.io', snippet: expect.stringContaining('v1.54.1, 1,325,893,534 downloads') });
  });

  it('Docker Hub', () => {
    const { results } = parseDockerHub(fixture('docker-hub.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'postgres', url: 'https://hub.docker.com/_/postgres', source: 'Docker Hub', snippet: expect.stringContaining('Docker Official Image, 1B+ pulls') });
  });

  it('pkg.go.dev', () => {
    const { results } = parseGoPackages(fixture('pkg-go-dev.json'));
    expect(results.map((r) => r.url)).toEqual(['https://pkg.go.dev/gopkg.in/yaml.v2', 'https://pkg.go.dev/gopkg.in/yaml.v3', 'https://pkg.go.dev/sigs.k8s.io/yaml']);
    expect(results[0]).toMatchObject({ source: 'pkg.go.dev', snippet: expect.stringContaining('(v2.4.0, imported by 43,006 modules)') });
  });

  it('RubyGems', () => {
    const { results } = parseRubyGems(fixture('rubygems.json'));
    expect(results.map((r) => r.title)).toEqual(['rails', 'rails-i18n', 'rails-html-sanitizer']);
    expect(results[0]).toMatchObject({ url: 'https://rubygems.org/gems/rails', source: 'RubyGems' });
  });

  it('Packagist', () => {
    const { results } = parsePackagist(fixture('packagist.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'monolog/monolog', url: 'https://packagist.org/packages/monolog/monolog', source: 'Packagist', snippet: expect.stringContaining('22,265 stars') });
  });

  it('Hex', () => {
    const { results } = parseHex(fixture('hex.json'));
    expect(results.map((r) => r.title)).toEqual(['phoenix', 'phoenix_pubsub', 'phoenix_template']);
    expect(results[0]).toMatchObject({ url: 'https://hex.pm/packages/phoenix', source: 'Hex', snippet: expect.stringMatching(/^Productive\. Reliable\. Fast\./) });
  });

  it('MetaCPAN', () => {
    const { results } = parseMetaCpan(fixture('metacpan.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'JSON', url: 'https://metacpan.org/pod/JSON', source: 'MetaCPAN', snippet: 'JSON (JavaScript Object Notation) encoder/decoder (JSON-4.12, by ISHIGAKI)' });
  });

  it('MDN', () => {
    const { results } = parseMdn(fixture('mdn.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'Fetch API', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API', source: 'MDN' });
    expect(results[0]!.snippet).not.toContain('<mark>');
  });

  it('Arch Wiki: English pages, wikitext unwrapped', () => {
    const { results } = parseArchWiki(fixture('arch-wiki.json'));
    expect(results.map((r) => r.title)).toEqual(['Systemd', 'Systemd tmpfile']);
    expect(results[0]).toMatchObject({ url: 'https://wiki.archlinux.org/title/Systemd', source: 'Arch Wiki', snippet: '' });
    expect(results[1]!.snippet).toBe('systemd#systemd-tmpfiles - temporary files');
  });

  it('Gentoo Wiki', () => {
    const { results } = parseGentooWiki(fixture('gentoo-wiki.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'Portage/Help/Upgrading Portage', url: 'https://wiki.gentoo.org/wiki/Portage/Help/Upgrading_Portage', source: 'Gentoo Wiki' });
    expect(results[0]!.snippet).toContain("Portage is Gentoo's main package manager.");
    expect(results[1]!.snippet).not.toMatch(/'''|<span/);
  });

  it('Hugging Face', () => {
    const { results } = parseHuggingFace(fixture('hugging-face.json'));
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({ title: 'meta-llama/Llama-3.1-8B-Instruct', url: 'https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct', source: 'Hugging Face', snippet: expect.stringContaining('text-generation, transformers, license llama3.1') });
  });

  it('reads a MediaWiki rate limit as a block', () => {
    expect(parseMediaWiki('{"error":{"code":"ratelimited"}}', 'https://x/', 'X').blocked).toBeTruthy();
  });
});

describe('developer engines ask and are refused', () => {
  it('ask registries for the subject, not the sentence', () => {
    expect(subject('how to install the tokio crate 1.40')).toBe('tokio');
    expect(subject('express rate limit middleware')).toBe('express rate limit');
  });

  it('send the query and keep what is about it', async () => {
    const { fetch, seen } = answer(200, fixture('npm.json'));
    const got = await npm().search(req('express npm package'), fetch, signal);
    expect(seen[0]!.url).toBe('https://registry.npmjs.org/-/v1/search?text=express&size=6');
    expect(got).toMatchObject({ outcome: 'ok', results: expect.arrayContaining([expect.objectContaining({ title: 'express' })]) });
    const gl = answer(200, fixture('gitlab.json'));
    await gitLab().search(req('tokio'), gl.fetch, signal);
    expect(gl.seen[0]!.url).toContain('search=tokio&order_by=star_count');
  });

  it('MetaCPAN is a POST with an Elasticsearch query', async () => {
    const { fetch, seen } = answer(200, fixture('metacpan.json'));
    expect(await metaCpan().search(req('JSON'), fetch, signal)).toMatchObject({ outcome: 'ok' });
    expect(seen[0]!.init.method).toBe('POST');
    expect(JSON.parse(String(seen[0]!.init.body)).query.bool.must[0].multi_match.query).toBe('JSON');
  });

  it("read Codeberg's 429, a 403 and PyPI's challenge as blocks", async () => {
    const busy = 'Search and filtering is seeing a high influx of requests for this repository.';
    expect(await codeberg().search(req('forgejo'), answer(429, busy).fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(await cratesIo().search(req('tokio'), answer(403, '{"errors":[{"detail":"no UA"}]}').fetch, signal)).toMatchObject({ outcome: 'blocked' });
    expect(await pypi().search(req('requests'), answer(200, fixture('pypi-challenge.html')).fetch, signal)).toMatchObject({ outcome: 'blocked', reason: expect.stringContaining('challenge') });
    expect(await archWiki().search(req('systemd'), answer(500, 'oops').fetch, signal)).toMatchObject({ outcome: 'error' });
  });
});
