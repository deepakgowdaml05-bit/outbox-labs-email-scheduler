import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'p',
  'br',
  'b',
  'i',
  'strong',
  'em',
  'u',
  's',
  'strike',
  'ul',
  'ol',
  'li',
  'blockquote',
  'a',
  'h1',
  'h2',
  'h3',
  'h4',
  'div',
  'span',
  'pre',
  'code',
];

const ALLOWED_ATTR = ['href', 'target', 'rel', 'style', 'class'];

/**
 * Uses the native Sanitizer API when available with a strict DOMPurify fallback.
 */
export function sanitizeForPreview(dirtyHtml: string): string {
  return DOMPurify.sanitize(dirtyHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
}

export function setSafeElementHtml(element: HTMLElement, dirtyHtml: string): void {
  const html = dirtyHtml || '';
  if ('setHTML' in Element.prototype) {
    (element as HTMLElement & { setHTML: (h: string, opts?: unknown) => void }).setHTML(html, {
      sanitizer: {
        elements: ALLOWED_TAGS,
        attributes: ALLOWED_ATTR,
      },
    });
    return;
  }
  element.innerHTML = sanitizeForPreview(html);
}
