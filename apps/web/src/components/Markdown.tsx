import ReactMarkdown, { type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';

const components: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
  // Remote images would load from other servers as soon as a note is shown, so they stay links.
  img: ({ src, alt }) => (
    <a href={src} target="_blank" rel="noopener noreferrer">
      {alt || src}
    </a>
  ),
  // A wide table scrolls on its own instead of widening the card.
  table: ({ node: _node, ...props }) => (
    <div className="overflow-x-auto">
      <table {...props} />
    </div>
  ),
};

const plugins = [remarkGfm, remarkBreaks];

/** Kept in compact previews; headings, lists, tables and the like become their plain text. */
const INLINE_ELEMENTS = ['p', 'br', 'strong', 'em', 'del', 'code', 'a'];

/**
 * Markdown as written by hand or by Claude: GitHub flavor (tables, task lists, bare links) with every
 * line break kept, so plain-text notes look as typed. Raw HTML is shown as text, never rendered.
 * `inline` keeps only emphasis, code and links, for line-clamped previews.
 */
export function Markdown({ text, className = '', inline = false }: { text: string; className?: string; inline?: boolean }) {
  return (
    <div className={`markdown ${inline ? 'markdown-inline' : ''} ${className}`}>
      <ReactMarkdown remarkPlugins={plugins} components={components} {...(inline ? { allowedElements: INLINE_ELEMENTS, unwrapDisallowed: true } : {})}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
