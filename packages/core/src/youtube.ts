import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { NotFoundError } from './errors.ts';
import { fetchPublicJson, fetchPublicUrl } from './fetch-url.ts';
import { isYoutubeId } from './schemas.ts';

const THUMB_WIDTH = 480;
const INFO_LIMIT = 500;

export interface YoutubeInfo {
  title: string | null;
  author: string | null;
}

export interface YoutubeFetchers {
  image: (url: string) => Promise<Uint8Array>;
  json: (url: string) => Promise<unknown>;
}

const defaultFetchers: YoutubeFetchers = {
  image: async (url) => (await fetchPublicUrl(url)).bytes,
  json: (url) => fetchPublicJson(url),
};

/**
 * Preview data for YouTube links in notes. The server fetches it so the browser never loads anything
 * from YouTube. Only the fixed YouTube hosts are contacted, with an id checked against the id format.
 * Thumbnails are cached on disk under `dir`, titles in memory.
 */
export class YoutubePreviews {
  private readonly info = new Map<string, YoutubeInfo>();
  private readonly pending = new Map<string, Promise<Buffer>>();

  constructor(
    private readonly dir: string | undefined,
    private readonly fetchers: YoutubeFetchers = defaultFetchers,
  ) {}

  private check(id: string) {
    if (!isYoutubeId(id)) throw new NotFoundError('Video', id);
  }

  /** A 480 px wide WebP of the video's thumbnail. */
  async thumbnail(id: string): Promise<Buffer> {
    this.check(id);
    const path = this.dir ? join(this.dir, `${id}.webp`) : null;
    if (path && existsSync(path)) return readFileSync(path);
    let job = this.pending.get(id);
    if (!job) {
      job = this.render(id, path).finally(() => this.pending.delete(id));
      this.pending.set(id, job);
    }
    return job;
  }

  private async render(id: string, path: string | null): Promise<Buffer> {
    let bytes: Uint8Array;
    let webp: Buffer;
    try {
      bytes = await this.fetchers.image(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`);
      webp = await sharp(bytes, { limitInputPixels: 10_000_000 }).resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    } catch {
      throw new NotFoundError('Thumbnail of video', id);
    }
    if (path) {
      mkdirSync(dirname(path), { recursive: true });
      const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        writeFileSync(temp, webp);
        renameSync(temp, path);
      } catch {
        rmSync(temp, { force: true });
      }
    }
    return webp;
  }

  /** Title and channel from YouTube's oEmbed endpoint; both null when YouTube doesn't answer. */
  async details(id: string): Promise<YoutubeInfo> {
    this.check(id);
    const cached = this.info.get(id);
    if (cached) return cached;
    const watch = `https://www.youtube.com/watch?v=${id}`;
    let result: YoutubeInfo = { title: null, author: null };
    try {
      const data = (await this.fetchers.json(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`)) as Record<string, unknown>;
      const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : null);
      result = { title: text(data?.title), author: text(data?.author_name) };
    } catch {
      // Not cached, so a later view tries again.
      return result;
    }
    if (this.info.size >= INFO_LIMIT) this.info.delete(this.info.keys().next().value!);
    this.info.set(id, result);
    return result;
  }
}
