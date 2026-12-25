import { describe, expect, it } from 'vitest';
import { linkIsWord, linkTarget } from './link-card.ts';

const at = (url: string) => {
  const t = linkTarget(url);
  return t && `${t.site} ${t.kind} ${t.id}${t.region ? ` ${t.region}` : ''} | ${t.name}`;
};

describe('linkTarget', () => {
  it.each([
    ['https://github.com/OpenIV-Team/RAGE-StringsDatabase', 'github repo OpenIV-Team/RAGE-StringsDatabase | RAGE-StringsDatabase'],
    ['https://www.github.com/a/b.git', 'github repo a/b | b'],
    ['https://github.com/a/b/blob/main/README.md', 'github repo a/b | b'],
    ['https://github.com/a/b/pull/12/files', 'github issue a/b#12 | b #12'],
    ['https://github.com/torvalds', 'github user torvalds | torvalds'],
    ['https://www.npmjs.com/package/@base-ui/react', 'npm package @base-ui/react | @base-ui/react'],
    ['https://pypi.org/project/numpy/', 'pypi package numpy | numpy'],
    ['https://huggingface.co/Qwen/Qwen3-8B', 'huggingface model Qwen/Qwen3-8B | Qwen3-8B'],
    ['https://huggingface.co/datasets/a/b', 'huggingface dataset a/b | b'],
    ['https://youtu.be/dQw4w9WgXcQ?t=3', 'youtube video dQw4w9WgXcQ | YouTube'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube video dQw4w9WgXcQ | YouTube'],
    ['https://de.wikipedia.org/wiki/Stra%C3%9Fe_(Verkehr)', 'wikipedia article Straße_(Verkehr) de | Straße (Verkehr)'],
    ['https://stackoverflow.com/questions/11227809/why', 'stackoverflow question 11227809 | Stack Overflow'],
    ['https://arxiv.org/pdf/1706.03762v7', 'arxiv paper 1706.03762 | arXiv 1706.03762'],
    ['https://news.ycombinator.com/item?id=8863', 'hackernews story 8863 | Hacker News'],
    ['https://store.steampowered.com/app/271590/Grand_Theft_Auto_V/', 'steam game 271590 | Grand Theft Auto V'],
    ['https://apps.apple.com/de/app/yelp/id284910350', 'appstore app 284910350 de | App Store'],
  ])('%s', (url, target) => expect(at(url)).toBe(target));

  it.each(['https://github.com', 'https://github.com/features/copilot', 'https://github.com/a/..', 'https://github.com.evil.test/a/b', 'https://evil.test/github.com/a/b', 'https://github.com:8443/a/b', 'https://user@github.com/a/b', 'javascript:alert(1)', 'https://en.wikipedia.org/wiki/File:X.jpg', 'https://youtube.com/@someone', 'https://huggingface.co/docs/hub', '/a/b'])('%s is none', (url) => expect(at(url)).toBeNull());
});

describe('linkIsWord', () => {
  it.each([
    ['strings, publicly available on ', '. '],
    ['laut ', ' kostet er mehr.'],
    ["That is in OpenIV's ", ' repository.'],
    ['', ' hosts the code.'],
    ['It is free. ', ' has the code.'],
    ['npm, PyPI, ', ' and more'],
    ['on npm and ', '.'],
  ])('%j link %j is a word', (before, after) => expect(linkIsWord(before, after)).toBe(true));
  it.each([
    ['There is no PC version yet. ', ''],
    ['There is no PC version yet ', '. And'],
    ['It sold five million copies ', ', a record.'],
    ['It ships in May. IGN ', ''],
    ['', ''],
    ['It ships in May. ', ' The price is open.'],
    ['It ships in May. ', ' and CNBC'],
  ])('%j link %j is a source', (before, after) => expect(linkIsWord(before, after)).toBe(false));
});
