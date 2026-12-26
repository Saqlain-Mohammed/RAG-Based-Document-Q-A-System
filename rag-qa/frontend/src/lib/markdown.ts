import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Markdown rendering for model output.
 *
 * Model output is untrusted: it can contain anything the document contained,
 * including markup. Every string that reaches `dangerouslySetInnerHTML` in this
 * app passes through here first, so sanitisation cannot be forgotten at a call
 * site.
 */

marked.setOptions({ breaks: true, gfm: true });

// Links open in a new tab, and `rel` is forced so a rendered link can never
// reach back into this window via `window.opener`.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

export function renderMarkdown(source: string): string {
  if (!source) return '';
  const html = marked.parse(source, { async: false }) as string;
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

/** Plain-text escape for the rare case where markdown is not wanted. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
