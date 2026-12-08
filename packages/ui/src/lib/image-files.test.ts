import { describe, expect, it } from 'vitest';
import { imageNameFor } from './image-files.ts';
import { blobOfUrl } from './platform.ts';

const SHA = 'ab'.repeat(32);

describe('saving an image', () => {
  it('knows a stored file by its address, on the desktop and on a server', () => {
    expect(blobOfUrl(`atelier-blob://${SHA}`)).toBe(SHA);
    expect(blobOfUrl(`https://atelier.example.com/api/blobs/${SHA}`)).toBe(SHA);
    expect(blobOfUrl(`https://atelier.example.com/sub/api/blobs/${SHA}?x=1`)).toBe(SHA);
    expect(blobOfUrl('https://example.com/cat.png')).toBeNull();
    expect(blobOfUrl('blob:https://x/123')).toBeNull();
  });

  it('names the file after the stored file or the page’s own name, with the right extension', () => {
    expect(imageNameFor(`atelier-blob://${SHA}`, 'image/jpeg')).toBe('image-ababab.jpg');
    expect(imageNameFor('https://example.com/photos/Akropolis%20Athen.webp', 'image/webp')).toBe('Akropolis Athen.webp');
    expect(imageNameFor('https://example.com/render?id=3', 'image/png')).toBe('image.png');
    expect(imageNameFor('data:image/png;base64,AAAA', 'image/png')).toBe('image.png');
  });
});
