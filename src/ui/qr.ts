// The QR code of a link, drawn as SVG on the device. Loaded only when needed.
import { create } from 'qrcode/lib/core/qrcode.js';

/** 97 modules across: denser ones are hard to read from a phone screen. */
const MAX_VERSION = 20;
/** The light border a reader needs. */
const QUIET = 4;

/** Null when the text is too long for a code a camera reads easily. */
export function qrSvg(text: string): string | null {
  for (const level of ['M', 'L'] as const) {
    let code;
    try { code = create(text, { errorCorrectionLevel: level }); } catch { continue; }
    if (code.version > MAX_VERSION) continue;
    const { size, data } = code.modules, w = size + 2 * QUIET;
    let d = '';
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y * size + x]) {
      let n = 1;
      while (x + n < size && data[y * size + x + n]) n++;
      d += `M${x + QUIET} ${y + QUIET}h${n}v1h-${n}z`;
      x += n;
    }
    return `<svg viewBox="0 0 ${w} ${w}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${w}v${w}H0z"/><path d="${d}"/></svg>`;
  }
  return null;
}
