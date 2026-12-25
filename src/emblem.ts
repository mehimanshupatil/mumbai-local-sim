/**
 * The sim's own emblem: a seal with "MUMBAI LOCAL" round the top and
 * "मुंबई लोकल" round the bottom, and in the middle the cab front of our own
 * EMU (pnpm bake:coach) on its track. One colour on paper, so the same drawing
 * serves the ticket's band, in its brown, and its security print, faint grey
 * (FollowTicket.tsx). Ours, not any railway's.
 */

/** The emblem as SVG markup, `ink` on `paper`. `id` keeps two copies in one document apart. */
export function emblemSvg({ ink, paper, size, id = 'e' }: { ink: string; paper: string; size?: number; id?: string }): string {
  const wh = size ? ` width="${size}" height="${size}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${wh}>${emblemBody(ink, paper, id)}</svg>`
}

function star(cx: number, cy: number, r: number): string {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5
    const rr = i % 2 ? r * 0.45 : r
    return `${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`
  })
  return `<polygon points="${pts.join(' ')}"/>`
}

function emblemBody(ink: string, paper: string, id: string): string {
  return [
    `<defs>`,
    // Ring text: round the top on a clockwise arc, round the bottom on an
    // anticlockwise one, so both read upright.
    `<path id="${id}-top" d="M 11.5 50 A 38.5 38.5 0 0 1 88.5 50"/>`,
    `<path id="${id}-bot" d="M 5.6 50 A 44.4 44.4 0 0 0 94.4 50"/>`,
    `<clipPath id="${id}-in"><circle cx="50" cy="50" r="33.4"/></clipPath>`,
    `</defs>`,
    `<circle cx="50" cy="50" r="48.6" fill="${paper}" stroke="${ink}" stroke-width="2.2"/>`,
    `<circle cx="50" cy="50" r="35.6" fill="none" stroke="${ink}" stroke-width="1.4"/>`,
    `<g fill="${ink}">`,
    `<text font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="9.5" letter-spacing="1.1">`,
    `<textPath href="#${id}-top" startOffset="50%" text-anchor="middle">MUMBAI LOCAL</textPath></text>`,
    `<text font-family="'Kohinoor Devanagari', 'Noto Sans Devanagari', sans-serif" font-weight="600" font-size="7.4" letter-spacing="0.5">`,
    `<textPath href="#${id}-bot" startOffset="50%" text-anchor="middle">मुंबई लोकल</textPath></text>`,
    star(7.6, 50, 3.2),
    star(92.4, 50, 3.2),
    `</g>`,
    // The cab front: body, destination display, the two windscreens, the
    // band with its twin headlights and unit plate, buffer beam, cowcatcher.
    `<g clip-path="url(#${id}-in)">`,
    `<path fill="${ink}" d="M35 71 L37 40 Q38 33 50 32.5 Q62 33 63 40 L65 71 Z"/>`,
    `<rect fill="${paper}" x="43" y="35.4" width="14" height="3" rx="0.6"/>`,
    `<path fill="${paper}" d="M38.7 41 L48.5 41 L48.5 51 L38.2 51 Z"/>`,
    `<path fill="${paper}" d="M51.5 41 L61.3 41 L61.8 51 L51.5 51 Z"/>`,
    `<rect fill="${paper}" x="36.4" y="54" width="27.2" height="1.2"/>`,
    `<circle fill="${paper}" cx="41.2" cy="59.6" r="2.1"/><circle fill="${paper}" cx="58.8" cy="59.6" r="2.1"/>`,
    `<circle fill="${ink}" cx="41.2" cy="59.6" r="0.8"/><circle fill="${ink}" cx="58.8" cy="59.6" r="0.8"/>`,
    `<rect fill="${paper}" x="46" y="62.4" width="8" height="3" rx="0.4"/>`,
    `<rect fill="${ink}" x="33" y="71" width="34" height="2.6"/>`,
    `<path fill="${ink}" d="M36 73.6 L64 73.6 L60.5 78 L39.5 78 Z"/>`,
    // The track it stands on, running out of the seal.
    `<g stroke="${ink}" stroke-linecap="round">`,
    `<path stroke-width="1.6" d="M43.5 78 L30 100 M56.5 78 L70 100"/>`,
    `<path stroke-width="1.2" d="M38 81.2 L62 81.2 M35 85.4 L65 85.4 M31.4 89.8 L68.6 89.8"/>`,
    `</g>`,
    `</g>`,
  ].join('')
}

/**
 * The ticket's security print, as a CSS background: the emblem in roundels
 * over rows of small text, faint, as UTS stationery carries its issuer's.
 */
export function watermarkTile(): string {
  const ink = '#5f5a54'
  const paper = '#f3f2ec'
  const copy = (x: number, id: string) =>
    `<svg x="${x - 13}" y="9" width="26" height="26" viewBox="0 0 100 100">${emblemBody(ink, paper, id)}</svg>`
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="58" viewBox="0 0 120 58">` +
    `<g opacity=".17">${copy(30, 'w1')}${copy(90, 'w2')}</g>` +
    `<g font-family="Arial" font-size="6" fill="#786a5c" fill-opacity=".18" letter-spacing=".5" text-anchor="middle">` +
    `<text x="30" y="50">MUMBAI LOCAL</text><text x="90" y="50">MUMBAI LOCAL</text></g></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
