/**
 * Every engine Atelier's own search can ask, by what it answers (like SearXNG's categories). The service orders and
 * routes them (service.ts); each family keeps its own rate limit and breaker, so an engine that refuses is left alone
 * for a while and the others carry on. An engine that refuses is reported blocked: nothing here solves a challenge.
 */
import type { Engine } from '../types.ts';
import { archWiki } from './arch-wiki.ts';
import { arxiv } from './arxiv.ts';
import { baidu } from './baidu.ts';
import { braveNews } from './brave-news.ts';
import { codeberg } from './codeberg.ts';
import { cratesIo } from './crates-io.ts';
import { crossref } from './crossref.ts';
import { ddgNews } from './ddg-news.ts';
import { discourse } from './discourse.ts';
import { doaj } from './doaj.ts';
import { dockerHub } from './docker-hub.ts';
import { dogpile } from './dogpile.ts';
import { europePmc } from './europe-pmc.ts';
import { gentooWiki } from './gentoo-wiki.ts';
import { gitLab } from './gitlab.ts';
import { tiger } from './tiger.ts';
import { swisscows } from './swisscows.ts';
import { google } from './google.ts';
import { hex } from './hex.ts';
import { huggingFace } from './hugging-face.ts';
import { internetArchive } from './internet-archive.ts';
import { lemmyComments, lemmyPosts } from './lemmy.ts';
import { mdn } from './mdn.ts';
import { metaCpan } from './metacpan.ts';
import { mojeek } from './mojeek.ts';
import { mwmbl } from './mwmbl.ts';
import { naver } from './naver.ts';
import { nominatim } from './nominatim.ts';
import { npm } from './npm.ts';
import { openAlex } from './openalex.ts';
import { openLibrary } from './open-library.ts';
import { packagist } from './packagist.ts';
import { pkgGoDev } from './pkg-go-dev.ts';
import { privacyWall } from './privacywall.ts';
import { pubmed } from './pubmed.ts';
import { qwant } from './qwant.ts';
import { qwantNews } from './qwant-news.ts';
import { reddit } from './reddit.ts';
import { reuters } from './reuters.ts';
import { rubyGems } from './rubygems.ts';
import { searchMySite } from './searchmysite.ts';
import { semanticScholar } from './semantic-scholar.ts';
import { sepiaSearch } from './sepiasearch.ts';
import { seznam } from './seznam.ts';
import { so360 } from './so360.ts';
import { sogou } from './sogou.ts';
import { sourceHut } from './sourcehut.ts';
import { startpage } from './startpage.ts';
import { tagesschau } from './tagesschau.ts';
import { tootfinder } from './tootfinder.ts';
import { wiby } from './wiby.ts';
import { wikidata } from './wikidata.ts';
import { wikimediaCommons } from './wikimedia-commons.ts';
import { wikinews } from './wikinews.ts';
import { wikiquote } from './wikiquote.ts';
import { wikivoyage } from './wikivoyage.ts';
import { wiktionary } from './wiktionary.ts';
import { yahoo } from './yahoo.ts';
import { yahooNews } from './yahoo-news.ts';
import { yandex } from './yandex.ts';
import { yep } from './yep.ts';
import { youtube } from './youtube.ts';

/**
 * General web engines after Atelier's first four (DuckDuckGo, Brave, DuckDuckGo Lite, Bing), in the order they're tried:
 * the big indexes first, then the small independent ones, then the regional ones (whose results the relevance checks
 * often turn away for an English query), Google last (it wants JavaScript from most automated requests).
 */
export const moreWeb = (): Engine[] => [
  startpage(),
  mojeek(),
  qwant(),
  yahoo(),
  yandex(),
  dogpile(),
  privacyWall(),
  yep(),
  mwmbl(),
  wiby(),
  searchMySite(),
  naver(),
  seznam(),
  baidu(),
  sogou(),
  so360(),
  tiger(),
  swisscows(),
  google(),
];

/** News feeds and news searches after Bing News and Google News. */
export const moreNews = (): Engine[] => [ddgNews(), braveNews(), yahooNews(), qwantNews(), reuters(), tagesschau(), wikinews()];

/**
 * Code hosts, registries, docs and wikis after Stack Exchange, Hacker News and GitHub. PyPI is left out: its search
 * wants JavaScript, and an engine that can only refuse would cost every programming search a request.
 */
export const moreDev = (): Engine[] => [
  gitLab(),
  codeberg(),
  sourceHut(),
  npm(),
  cratesIo(),
  dockerHub(),
  pkgGoDev(),
  rubyGems(),
  packagist(),
  hex(),
  metaCpan(),
  mdn(),
  archWiki(),
  gentooWiki(),
  huggingFace(),
  discourse(),
];

/** Papers and studies. */
export const science = (): Engine[] => [arxiv(), pubmed(), europePmc(), crossref(), openAlex(), doaj(), semanticScholar()];

/** What people say: forums, link aggregators, video. (Mastodon without an account finds only accounts and hashtags.) */
export const community = (): Engine[] => [reddit(), lemmyPosts(), lemmyComments(), tootfinder(), youtube(), sepiaSearch()];

/** Dictionaries, maps, books, structured facts: asked with Wikipedia when the web engines answer nothing. */
export const reference = (): Engine[] => [wikidata(), wiktionary(), wikivoyage(), wikiquote(), wikimediaCommons(), nominatim(), openLibrary(), internetArchive()];

/** How many engines Atelier's own search can ask, with its first ten (four web, two news, three developer, Wikipedia). */
export const engineCount = (): number => 10 + moreWeb().length + moreNews().length + moreDev().length + science().length + community().length + reference().length;
