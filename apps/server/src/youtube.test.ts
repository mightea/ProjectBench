import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, YoutubePreviews, type Db } from '@projectbench/core';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, SESSION_COOKIE } from './app.ts';

const ID = 'HI-dJMbmcS0';

let close: () => void;
let db: Db;
let dir: string;
let app: ReturnType<typeof createApp>;
let cookie = '';
let fetched: string[];
let jpeg: Buffer;

beforeEach(async () => {
  const handle = openDb({ filename: ':memory:' });
  close = handle.close;
  db = handle.db;
  dir = mkdtempSync(join(tmpdir(), 'projectbench-youtube-'));
  fetched = [];
  jpeg = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#2F5BEA' } }).jpeg().toBuffer();
  const youtube = new YoutubePreviews(join(dir, 'youtube'), {
    image: async (url) => {
      fetched.push(url);
      if (!url.includes(ID)) throw new Error('404');
      return jpeg;
    },
    json: async (url) => {
      fetched.push(url);
      return { title: 'Reinigung der AutoDos-Einheit', author_name: 'Miele', html: '<iframe>' };
    },
  });
  app = createApp({ db, config: { secureCookies: false, webDist: '/nonexistent', filesDir: dir }, youtube });
  const res = await app.request('/api/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'workbench-2026' }),
  });
  cookie = `${SESSION_COOKIE}=${res.headers.get('set-cookie')!.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))![1]}`;
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string, withCookie = true) => app.request(path, { headers: withCookie ? { cookie } : {} });

describe('YouTube previews', () => {
  it('needs a session', async () => {
    expect((await get(`/api/youtube/${ID}/thumb`, false)).status).toBe(401);
    expect((await get(`/api/youtube/${ID}`, false)).status).toBe(401);
  });

  it('serves a sandboxed WebP thumbnail from the fixed host and caches it on disk', async () => {
    const res = await get(`/api/youtube/${ID}/thumb`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(480);
    expect(fetched).toEqual([`https://i.ytimg.com/vi/${ID}/hqdefault.jpg`]);
    expect(existsSync(join(dir, 'youtube', `${ID}.webp`))).toBe(true);

    expect((await get(`/api/youtube/${ID}/thumb`)).status).toBe(200);
    expect(fetched).toHaveLength(1);
  });

  it('refuses ids that are not video ids without fetching anything', async () => {
    for (const id of ['short', '..%2F..%2Fetc', 'HI-dJMbmcS0x', 'HI-dJMbmc%2F0']) {
      expect((await get(`/api/youtube/${id}/thumb`)).status, id).toBe(404);
      expect((await get(`/api/youtube/${id}`)).status, id).toBe(404);
    }
    expect(fetched).toEqual([]);
  });

  it('answers 404 when YouTube has no thumbnail', async () => {
    expect((await get('/api/youtube/abcdefghijk/thumb')).status).toBe(404);
  });

  it('returns only the title and channel, cached after the first call', async () => {
    const res = await get(`/api/youtube/${ID}`);
    expect(await res.json()).toEqual({ title: 'Reinigung der AutoDos-Einheit', author: 'Miele' });
    await get(`/api/youtube/${ID}`);
    expect(fetched).toEqual([`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ID}`)}`]);
  });
});
