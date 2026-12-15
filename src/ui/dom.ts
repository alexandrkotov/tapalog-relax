export function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error('Missing element ' + selector);
  return el;
}

export function h(tag: string, attrs: Record<string, string> = {}, text?: string): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escape(s: string): string {
  return s.replace(/[&<>"']/g, c => ESC[c]);
}

/** 65 → "1:05", 3725 → "1:02:05". Rounds up so the display never shows 0 early. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-6));
  const hh = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return hh ? hh + ':' + two(mm) + ':' + two(ss) : mm + ':' + two(ss);
}
