/** Escape y saneado del HTML del ticket. La copia se muestra sin scripts ni recursos externos. */

export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const RECEIPT_COPY_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

const SCRIPT_TAG = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const DANGEROUS_TAGS = /<\/?(?:iframe|object|embed|link|base|form|svg|math)\b[^>]*>/gi;
const EVENT_HANDLER = /\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const JS_URL = /\s(?:href|src|xlink:href)\s*=\s*(['"]?)\s*javascript:[^'"\s>]*/gi;

export const isEmbeddedLogoSrc = (src: string): boolean =>
  /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(src.trim());

export const sanitizeReceiptHtml = (html: string): string => {
  let next = String(html ?? '');
  next = next.replace(SCRIPT_TAG, '');
  next = next.replace(/<script\b[^>]*>/gi, '');
  next = next.replace(DANGEROUS_TAGS, '');
  next = next.replace(EVENT_HANDLER, '');
  next = next.replace(JS_URL, '');
  next = next.replace(/<img\b([^>]*)>/gi, (_match, attrs: string) => {
    const srcMatch = /\ssrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const src = srcMatch?.[2] ?? srcMatch?.[3] ?? srcMatch?.[4] ?? '';
    if (!isEmbeddedLogoSrc(src)) {
      return '';
    }
    return `<img${attrs.replace(EVENT_HANDLER, '')}>`;
  });
  return next;
};

export const receiptHtmlIsSafeToDisplay = (html: string): boolean => {
  const sanitized = sanitizeReceiptHtml(html);
  return (
    !/<script\b/i.test(sanitized) &&
    !/\son[a-z]+\s*=/i.test(sanitized) &&
    !/javascript:/i.test(sanitized) &&
    !/<(?:iframe|object|embed)\b/i.test(sanitized) &&
    !/src\s*=\s*['"]?(?:https?:|\/\/|\/)/i.test(sanitized)
  );
};
