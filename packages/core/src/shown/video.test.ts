import { describe, expect, it } from 'vitest';
import { chapterFor, chaptersOf, findVideo, videoId } from './video.ts';

describe('videos', () => {
  it('knows YouTube addresses and no others', () => {
    for (const url of ['https://www.youtube.com/watch?v=rfscVS0vtbw&t=5', 'https://youtu.be/rfscVS0vtbw', 'https://m.youtube.com/shorts/rfscVS0vtbw']) expect(videoId(url)).toBe('rfscVS0vtbw');
    for (const url of ['https://evil.example/watch?v=rfscVS0vtbw', 'https://youtube.com.evil.example/watch?v=rfscVS0vtbw', 'https://youtu.be/../x', 'nonsense']) expect(videoId(url)).toBeNull();
  });

  it('reads the chapters of a description, and makes none up', () => {
    expect(chaptersOf('Course\n⌨️ (0:00) Introduction\n05:20 - While Loops\n(1:02:03) Files\nFollow us')).toEqual([{ at: 0, name: 'Introduction' }, { at: 320, name: 'While Loops' }, { at: 3723, name: 'Files' }]);
    expect(chaptersOf('Live at 20:15 tonight')).toEqual([]);
    expect(chaptersOf('9:00 Doors\n8:30 Coffee')).toEqual([]);
    expect(chapterFor([{ at: 0, name: 'Intro' }, { at: 9, name: 'Replacing the battery' }], 'the battery swap')?.at).toBe(9);
    expect(chapterFor([{ at: 0, name: 'Intro' }], 'the battery swap')).toBeNull();
  });

  it('is null for a video that isn’t there, and stands without its page', async () => {
    const fetcher = (about: Response) => (async (url: string) => (url.includes('oembed') ? about : new Response('', { status: 429 }))) as never;
    expect(await findVideo(fetcher(new Response('Not Found', { status: 404 })), 'https://youtu.be/rfscVS0vtbw', new AbortController().signal)).toBeNull();
    expect(await findVideo(fetcher(new Response(JSON.stringify({ title: 'Learn', author_name: 'fCC' }))), 'https://youtu.be/rfscVS0vtbw', new AbortController().signal)).toEqual({ url: 'https://www.youtube.com/watch?v=rfscVS0vtbw', title: 'Learn', channel: 'fCC', chapters: [] });
  });
});
