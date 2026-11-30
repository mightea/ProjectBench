import { youtubeIds } from '@projectbench/core/schemas';
import { useState } from 'react';
import { useYoutubeInfo } from '../lib/queries.ts';
import { PlayIcon } from './icons.tsx';

/** Videos past this many in one text stay plain links. */
const MAX_CARDS = 3;

/** A linked YouTube video: thumbnail and title, fetched through the server, opening on YouTube. */
export function YoutubeCard({ id }: { id: string }) {
  const { data } = useYoutubeInfo(id);
  const [broken, setBroken] = useState(false);
  const title = data?.title ?? 'YouTube video';
  return (
    <a
      href={`https://www.youtube.com/watch?v=${id}`}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 w-full max-w-md items-center gap-3 rounded-xl border border-line bg-surface p-1.5 pr-3 text-left hover:bg-ground"
    >
      <span className="relative flex aspect-video w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-line-soft">
        {!broken && (
          <img
            src={`/api/youtube/${encodeURIComponent(id)}/thumb`}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setBroken(true)}
            className="absolute inset-0 size-full object-cover"
          />
        )}
        <span className="relative flex size-8 items-center justify-center rounded-full bg-ink/70 text-ground">
          <PlayIcon width={14} height={14} className="translate-x-px" />
        </span>
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="line-clamp-2 text-[13px] leading-snug font-semibold text-ink">{title}</span>
        <span className="truncate text-xs text-muted">{data?.author ? `YouTube · ${data.author}` : 'YouTube'}</span>
        <span className="sr-only">(opens in a new tab)</span>
      </span>
    </a>
  );
}

/** Cards for the YouTube links in a text, below it. Renders nothing when there are none. */
export function YoutubeCards({ text }: { text: string }) {
  const ids = youtubeIds(text).slice(0, MAX_CARDS);
  if (ids.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {ids.map((id) => (
        <YoutubeCard key={id} id={id} />
      ))}
    </div>
  );
}
