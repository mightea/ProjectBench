import { NotFoundError, type YoutubePreviews } from '@projectbench/core';
import { Hono } from 'hono';

/** GET /api/youtube/:id (title, channel) and /api/youtube/:id/thumb. The caller checks the session. */
export function youtubeRoutes(previews: YoutubePreviews) {
  const youtube = new Hono();

  youtube.onError((err, c) => {
    if (err instanceof NotFoundError) return c.json({ error: err.message }, 404);
    console.error(err);
    return c.json({ error: 'Internal error' }, 500);
  });

  youtube.get('/:id', async (c) => {
    const info = await previews.details(c.req.param('id'));
    c.header('Cache-Control', 'private, max-age=86400');
    return c.json(info);
  });

  youtube.get('/:id/thumb', async (c) => {
    const bytes = await previews.thumbnail(c.req.param('id'));
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, max-age=604800',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  return youtube;
}
