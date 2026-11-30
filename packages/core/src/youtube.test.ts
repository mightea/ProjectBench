import { describe, expect, it } from 'vitest';
import { youtubeId, youtubeIds } from './schemas.ts';

describe('youtubeId', () => {
  it.each([
    ['https://www.youtube.com/watch?v=HI-dJMbmcS0', 'HI-dJMbmcS0'],
    ['https://youtube.com/watch?feature=share&v=HI-dJMbmcS0&t=42', 'HI-dJMbmcS0'],
    ['https://m.youtube.com/watch?v=HI-dJMbmcS0', 'HI-dJMbmcS0'],
    ['https://music.youtube.com/watch?v=HI-dJMbmcS0', 'HI-dJMbmcS0'],
    ['https://youtu.be/HI-dJMbmcS0?si=abc', 'HI-dJMbmcS0'],
    ['https://www.youtube.com/shorts/HI-dJMbmcS0', 'HI-dJMbmcS0'],
    ['https://www.youtube.com/embed/HI-dJMbmcS0', 'HI-dJMbmcS0'],
    ['https://www.youtube-nocookie.com/embed/HI-dJMbmcS0', 'HI-dJMbmcS0'],
    ['https://www.youtube.com/live/HI-dJMbmcS0', 'HI-dJMbmcS0'],
  ])('reads %s', (url, id) => {
    expect(youtubeId(url)).toBe(id);
  });

  it.each([
    'https://youtube.com.evil.test/watch?v=HI-dJMbmcS0',
    'https://evilyoutube.com/watch?v=HI-dJMbmcS0',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?v=HI-dJMbmcS0/../x',
    'https://www.youtube.com/channel/UCabcdefghij',
    'https://www.youtube.com/@miele',
    'javascript:alert(1)//youtu.be/HI-dJMbmcS0',
    'not a url',
  ])('ignores %s', (url) => {
    expect(youtubeId(url)).toBeNull();
  });
});

describe('youtubeIds', () => {
  it('finds bare and Markdown links once each, without trailing punctuation', () => {
    const text = 'Video: https://www.youtube.com/watch?v=HI-dJMbmcS0. Also [short](https://youtu.be/HI-dJMbmcS0) and https://youtu.be/abcdefghijk!';
    expect(youtubeIds(text)).toEqual(['HI-dJMbmcS0', 'abcdefghijk']);
  });
});
