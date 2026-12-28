// Paints the coach's texture layers as SVG, in metres, and renders them with Chromium.
// Atlas: right side (top SIDE_H rows: along-coach u, height v), left side (the next SIDE_H rows,
// u from the coach's +y end, so it reads as seen from that side), roof (bottom ROOF_H rows).
// Each side is drawn by the same code from its own point of view: `mirror` flips the layout's
// positions, never the lettering.
// Run by `pnpm bake:coach`. Writes each layer as .svg and .png into assets/coach/textures/.
// Devanagari is shaped by Chromium with the system's Kohinoor Devanagari (macOS).
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const TYPE = process.argv[2] ?? 'A'
const dir = path.resolve(here, `../../assets/coach/${TYPE}/textures`)
fs.mkdirSync(dir, { recursive: true })
const Lo = JSON.parse(fs.readFileSync(path.join(here, 'layout.json'), 'utf8'))
const KIND = TYPE.split('-')
Object.assign(Lo, Lo.TYPES[KIND[0]])
// C-plain, a cab coach inside the Rake: C's layout and its crew door, kept shut, but no cab.
if (KIND.includes('plain')) delete Lo.CAB
// An AC coach (A-ac, ...): its type's layout with the AC differences over it (layout.json AC).
const AC = KIND.includes('ac')
if (AC) {
  const { TYPES: acTypes, _: _note, DOOR: _door, RMPU: _rmpu, GANGWAY: _gangway, ...acAll } = Lo.AC
  Object.assign(Lo, acAll, acTypes[KIND[0]] ?? {})
}
// A window is its centre, or its centre and width.
const WIN_WIDTH = new Map(Lo.WINDOWS.map((w) => (Array.isArray(w) ? [w[0], w[1]] : [w, Lo.WIN_W])))
Lo.WINDOWS = [...WIN_WIDTH.keys()]
const winW = (y) => WIN_WIDTH.get(Math.abs(y) < 1e-9 ? 0 : y) ?? WIN_WIDTH.get(-y) ?? Lo.WIN_W
const T = Lo.TEX, W = T.W, H = 2 * T.SIDE_H + T.ROOF_H
const ZS = T.Z1 - T.Z0
// Side coordinates: x = metres from the coach's left end, y = metres down from Z1.
const X = (y) => y + Lo.L / 2, Y = (z) => T.Z1 - z
const sideAt = (k) => `<g transform="translate(0 ${k * T.SIDE_H}) scale(${W / Lo.L} ${T.SIDE_H / ZS})">`
const roofOpen = `<g transform="translate(0 ${2 * T.SIDE_H}) scale(${W / Lo.L} ${T.ROOF_H / (2 * Lo.HW)})">`
const rect = (y0, y1, z0, z1, attrs) => `<rect x="${X(y0)}" y="${Y(z1)}" width="${y1 - y0}" height="${z1 - z0}" ${attrs}/>`
// Text in metres: the side group is stretched (more px/m vertically), so undo it per glyph run.
const ASPECT = (T.SIDE_H / ZS) / (W / Lo.L)
const text = (y, z, size, str, attrs = '') =>
  `<text transform="translate(${X(y)} ${Y(z)}) scale(1 1)" font-size="${size}" ${attrs}>${str}</text>`
const textc = (y, z, size, str, attrs = '') => text(y, z, size, str, `text-anchor="middle" ${attrs}`)
const win = (y, grow = 0, w = Lo.WIN_W) => `<rect x="${X(y - w / 2 - grow)}" y="${Y(Lo.WIN_HI + grow)}" width="${w + 2 * grow}" height="${Lo.WIN_HI - Lo.WIN_LO + 2 * grow}" rx="${Lo.WIN_R + grow}" ry="${Lo.WIN_R + grow}"`
const svg = (body, bg, crisp = false) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"${crisp ? ' shape-rendering="crispEdges"' : ''}>
<rect width="${W}" height="${H}" fill="${bg}"/>${body}</svg>`
const font = `font-family="Arial, Helvetica, sans-serif" font-weight="bold"`
const deva = `font-family="Kohinoor Devanagari, Devanagari Sangam MN, sans-serif" font-weight="600"`

// --- mask: R band, G light lettering, B dark lettering ----------------------
// One side's layout seen from that side: S.m is 1 for the right side, -1 for the left.
const view = (m) => {
  const f = (y) => m * y
  const S = { m, DOORS: Lo.DOORS.map(f), WINDOWS: Lo.WINDOWS.map(f), winW: (y) => winW(m * y) }
  if (Lo.EQUIP_PANEL) S.EQUIP_PANEL = Lo.EQUIP_PANEL.map(f)
  if (Lo.SINGLE_DOOR) S.SINGLE_DOOR = [f(Lo.SINGLE_DOOR[0]), Lo.SINGLE_DOOR[1]]
  S.at = f
  return S
}
const SIDES = [view(1), view(-1)]
const SH = Lo.SHIFT ?? 0   // a longer coach type moves the trailer's lettering with its doors
// The coach number, near the end, moved off a single door that would cover it (B's equipment door, #153).
const NUM_AT = (() => {
  const y = -9.95 + SH, d = Lo.SINGLE_DOOR
  return d && Math.abs(y - d[0]) < d[1] / 2 + 0.3 ? d[0] + d[1] / 2 + 0.45 : y
})()
const maskSide = (S) => `
  ${rect(-Lo.L / 2, Lo.L / 2, T.Z0, Lo.BAND[1], 'fill="#f00"')}
  ${rect(-Lo.L / 2, Lo.L / 2, Lo.LINE[0], Lo.LINE[1], 'fill="#f00"')}
  ${Lo.STRIPE ? rect(-Lo.L / 2, Lo.L / 2, Lo.STRIPE[0], Lo.STRIPE[1], 'fill="#f00"') : ''}
  ${S.EQUIP_PANEL ? `<polygon fill="#f00" points="${X(S.EQUIP_PANEL[0])},${Y(Lo.LINE[1])} ${X(S.EQUIP_PANEL[1])},${Y(Lo.LINE[1])} ${X(S.EQUIP_PANEL[2])},${Y(T.Z0)} ${X(S.EQUIP_PANEL[0])},${Y(T.Z0)}"/>` : ''}
  ${rect(-Lo.L / 2, Lo.L / 2, T.Z0, Lo.FLOOR + 0.05, 'fill="#0f0"')}
  ${S.EQUIP_PANEL ? textc(S.at(Lo.EQUIP_PANEL[0] + 1.25), 2.33, 0.78, 'परे', `${deva} fill="#0f0"`) + textc(S.at(Lo.EQUIP_PANEL[0] + 1.25), 1.39, 0.86, 'WR', `${font} fill="#0f0"`) : ''}
  ${AC
    ? textc(S.at(Lo.WR_AT ?? -5.45 + SH), Lo.WR[0], Lo.WR[1], 'WR', `${font} fill="#00f" letter-spacing="0.02"`)
    : textc(S.at(Lo.WR_AT ?? -5.45 + SH), Lo.BAND[0] + 0.07, 0.4, 'WR', `${font} fill="#0f0" letter-spacing="0.02"`)}
  ${textc(S.at(4.75 + SH), Lo.BAND[0] + 0.12, 0.24, 'पश्चिम रेलवे', `${deva} fill="#0f0"`)}
  ${textc(S.at(-0.5 + SH), 3.07, 0.105, 'WESTERN RAILWAY', `${font} fill="#00f"`)}
  ${textc(S.at(NUM_AT), 3.07, 0.12, Lo.NUMBER, `${font} fill="#00f"`)}`
const mask = svg(SIDES.map((S, k) => `${sideAt(k)}${maskSide(S)}</g>`).join(''), '#000')

// --- paint: fixed-colour art (flag, class boards), alpha where it applies ----
const flag = (y, z) => `<g transform="translate(${X(y)} ${Y(z)})">
  <rect width="0.2" height="0.045" fill="#ff9933"/><rect y="0.045" width="0.2" height="0.045" fill="#ffffff"/>
  <rect y="0.09" width="0.2" height="0.045" fill="#138808"/><circle cx="0.1" cy="0.0675" r="0.017" fill="none" stroke="#000080" stroke-width="0.004"/></g>`
const BOARD_W = 0.42, BOARD_H = 0.5, BOARD_GAP = (Lo.PANEL_W - BOARD_W) / 2  // boards centred in the panel
const classBoard = (y, lines) => `<g transform="translate(${X(y)} ${Y(Lo.DOOR_TOP - 0.3)})">
  <rect width="${BOARD_W}" height="${BOARD_H}" fill="#f6f4ee" stroke="#333" stroke-width="0.008"/>
  <text x="0.035" y="0.12" font-size="0.07" ${deva} fill="#111">${lines[0]}</text>
  <line x1="0.03" y1="0.16" x2="${BOARD_W - 0.03}" y2="0.16" stroke="#333" stroke-width="0.005"/>
  <text x="0.035" y="0.26" font-size="0.07" ${deva} fill="#111">${lines[1]}</text>
  <line x1="0.03" y1="0.3" x2="${BOARD_W - 0.03}" y2="0.3" stroke="#333" stroke-width="0.005"/>
  <text x="0.035" y="0.385" font-size="0.042" ${font} font-weight="normal" fill="#111">${lines[2]}</text>
  <line x1="0.03" y1="0.42" x2="${BOARD_W - 0.03}" y2="0.42" stroke="#333" stroke-width="0.005"/></g>`
const PW = Lo.PANEL_W
// Beside the door, each side: the sign column starts BOARD_GAP from the door edge.
const signLeft = (d) => d - Lo.DOOR_W / 2 - BOARD_GAP - BOARD_W
const signRight = (d) => d + Lo.DOOR_W / 2 + BOARD_GAP
// The class plate: white, black numeral bars (I or II), centred over the board.
const mark = (y0, n) => `<g transform="translate(${X(y0 + BOARD_W / 2 - 0.075)} ${Y(Lo.DOOR_TOP + 0.0)})">
  <rect width="0.15" height="0.25" rx="0.015" fill="#f6f4ee" stroke="#333" stroke-width="0.008"/>
  ${(n === 2 ? [0.045, 0.085] : [0.065]).map((x) => `<rect x="${x}" y="0.05" width="0.022" height="0.15" fill="#111"/>`).join('')}</g>`
const wheelchair = (x, y) => `<g transform="translate(${x} ${y}) scale(0.0045)" fill="none" stroke="#111" stroke-width="3">
  <circle cx="22" cy="6" r="4.5" fill="#111"/><path d="M20 12 L20 30 L36 30 L42 44" /><path d="M20 20 L32 20"/>
  <path d="M16 22 A12 12 0 1 0 34 38"/></g>`
const crab = (x, y) => `<g transform="translate(${x} ${y}) scale(0.0045)" fill="#111">
  <ellipse cx="25" cy="28" rx="13" ry="9"/><circle cx="10" cy="12" r="5"/><circle cx="40" cy="12" r="5"/>
  <path d="M14 22 L10 15 M36 22 L40 15 M14 32 L5 40 M36 32 L45 40 M16 36 L10 46 M34 36 L40 46" stroke="#111" stroke-width="3"/></g>`
// Divyangjan door, after the reference photos: under the II plate an icon board
// (wheelchair, crab), then text boards. Left: reservation and the pregnancy notice;
// right: the Disabilities Act notice. Icons are our own drawings.
const iconBoard = () => `<rect width="${BOARD_W}" height="0.21" rx="0.015" fill="#f4f1e6" stroke="#222" stroke-width="0.007"/>
  ${[0.105, 0.315].map((cx) => `<circle cx="${cx}" cy="0.105" r="0.088" fill="none" stroke="#111" stroke-width="0.007"/>`).join('')}
  <g transform="translate(0.035 0.035) scale(0.62)">${wheelchair(0, 0).replace('scale(0.0045)', 'scale(0.0045)')}</g>
  <g transform="translate(0.245 0.035) scale(0.62)">${crab(0, 0)}</g>`
// A board of sections; each section is lines of [text, isDevanagari].
const textBoard = (sections, size = 0.03, lead = 0.046, centre = false) => {
  let y = 0, body = ''
  sections.forEach((lines, k) => {
    if (k) body += `<line x1="0.012" y1="${y}" x2="${BOARD_W - 0.012}" y2="${y}" stroke="#222" stroke-width="0.005"/>`
    lines.forEach(([t, dv]) => { y += lead; body += `<text x="${centre ? BOARD_W / 2 : 0.02}" y="${y - 0.012}" ${centre ? 'text-anchor="middle"' : ''} font-size="${dv ? size : size * 0.8}" ${dv ? deva : font} fill="#111">${t}</text>` })
    y += 0.012
  })
  return { h: y, svg: body }
}
const boards = (y0, list) => {
  let z = Lo.DOOR_TOP - 0.3, out = ''
  for (const b of list) {
    const { h, svg } = b === 'icons' ? { h: 0.21, svg: iconBoard() } : b
    out += `<g transform="translate(${X(y0)} ${Y(z)})">${b === 'icons' || b === seniorBoard ? '' : `<rect width="${BOARD_W}" height="${h}" rx="0.015" fill="#f4f1e6" stroke="#222" stroke-width="0.007"/>`}${svg}</g>`
    z -= h + 0.035
  }
  return out
}
const RESERVED = textBoard([
  [['कर्करोगग्रस्तांसाठी आणि', 1], ['दिव्यांगजणांसाठी राखीव', 1]],
  [['कैंसर पीड़ितों एवं', 1], ['दिव्यांगजन के लिए आरक्षित', 1]],
  [['RESERVED FOR DIVYANGJAN', 0], ['& CANCER PATIENTS', 0]]])
const PREGNANCY = textBoard([
  [['गर्भवती स्त्रियांसाठी', 1], ['(प्रसुती काळ जवळ असलेल्या)', 1]],
  [['गर्भवती महिलाओं के लिए', 1], ['(प्रसूति समय नजदीक होने पर)', 1]],
  [['WOMEN IN ADVANCE STAGE', 0], ['OF PREGNANCY ALSO ALLOWED', 0]]], 0.028, 0.042)
const ACT = textBoard([
  [['दिव्यांग अधिनियम 2016', 1], ['अंतर्गत अतिक्रमण करणाऱ्यांवर', 1], ['दंडात्मक कारवाई केली जाईल.', 1]],
  [['दिव्यांग अधिनियम 2016 के', 1], ['तहत अतिक्रमियों पर मुकदमा', 1], ['चलाया जायेगा।', 1]],
  [['TRESPASSERS WILL BE', 0], ['PROSECUTED UNDER', 0], ['DISABILITIES ACT 2016.', 0]]], 0.029, 0.044)
// Senior citizens (seats 1 to 7 of a second-class compartment), after the reference
// photos: a large yellow square with a seated figure and a cane on one side of the
// door, a board on the other. The figure is our own drawing.
const seniorFigure = (fill) => `<g fill="${fill}" stroke="${fill}">
  <circle cx="0.36" cy="0.14" r="0.075" stroke="none"/>
  <path d="M0.3 0.25 L0.3 0.55 L0.56 0.55 L0.56 0.8" fill="none" stroke-width="0.07" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M0.2 0.3 L0.2 0.62 L0.42 0.62" fill="none" stroke-width="0.04" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M0.3 0.36 L0.62 0.4 L0.66 0.86" fill="none" stroke-width="0.03" stroke-linecap="round"/></g>`
const seniorSquare = (y0) => `<g transform="translate(${X(y0 + 0.03)} ${Y(Lo.DOOR_TOP - 0.36)})">
  <rect width="0.36" height="0.4" rx="0.02" fill="#e9a823"/>
  <g transform="translate(0.03 0.03) scale(0.36)">${seniorFigure('#f6f4ee')}</g></g>`
const seniorBoard = (() => {
  const t = textBoard([
    [['द्वितीय श्रेणी', 1], ['ज्येष्ठ नागरिकांसाठी', 1], ['24 तास', 1], ['बैठक क्र. 1 ते 7 पर्यंत', 1]],
    [['दूसरा दर्जा', 1], ['वरिष्ठ नागरिकों के लिए', 1], ['24 घंटे', 1], ['आसन क्र. 1 से 7 तक', 1]],
    [['SECOND CLASS', 0], ['FOR SENIOR CITIZENS', 0], ['24 HRS', 0], ['SEAT No. 1 TO 7', 0]]], 0.031, 0.041, true)
  const top = 0.15
  return { h: t.h + top, svg: `<rect width="${BOARD_W}" height="${t.h + top}" rx="0.02" fill="#f4f1e6" stroke="#222" stroke-width="0.007"/>
  <rect x="${BOARD_W / 2 - 0.06}" y="0.02" width="0.12" height="0.11" fill="#111"/>
  <g transform="translate(${BOARD_W / 2 - 0.05} 0.025) scale(0.1)">${seniorFigure('#f6f4ee')}</g>
  <line x1="0" y1="${top}" x2="${BOARD_W}" y2="${top}" stroke="#222" stroke-width="0.005"/>
  <g transform="translate(0 ${top})">${t.svg}</g>` }
})()
const senior = (d) => mark(signLeft(d), 2) + seniorSquare(signLeft(d)) +
  mark(signRight(d), 2) + boards(signRight(d), [seniorBoard])
const disabled = (d) => mark(signLeft(d), 2) + boards(signLeft(d), ['icons', RESERVED, PREGNANCY]) +
  mark(signRight(d), 2) + boards(signRight(d), ['icons', ACT])
// The ladies' portrait: a large oval with a red ring, a woman in a grey blazer
// (our own simple drawing, after the real plates' layout).
const portrait = (y0) => `<g transform="translate(${X(y0 + 0.21)} ${Y(2.5)})">
  <ellipse rx="0.19" ry="0.25" fill="#f4f1ea" stroke="#d2283a" stroke-width="0.016"/>
  <clipPath id="oval${Math.round(y0 * 100)}"><ellipse rx="0.18" ry="0.24"/></clipPath>
  <g clip-path="url(#oval${Math.round(y0 * 100)})">
    <path d="M-0.05 -0.15 Q-0.06 -0.215 0 -0.215 Q0.06 -0.215 0.05 -0.15 L0.06 -0.02 L0.03 -0.03 L0.03 -0.12 L-0.03 -0.12 L-0.04 0.0 L-0.065 -0.01 Z" fill="#1d1715"/>
    <ellipse cy="-0.15" rx="0.032" ry="0.042" fill="#e6bda0"/>
    <rect x="-0.012" y="-0.115" width="0.024" height="0.03" fill="#e6bda0"/>
    <path d="M-0.1 0.26 L-0.1 -0.02 Q-0.09 -0.08 -0.03 -0.088 L0 -0.02 L0.03 -0.088 Q0.09 -0.08 0.1 -0.02 L0.1 0.26 Z" fill="#7b7d85"/>
    <path d="M-0.03 -0.088 L0 -0.02 L0.03 -0.088 Z" fill="#f4f4f4"/>
    <path d="M-0.09 0.04 Q0 0.01 0.09 0.05 L0.09 0.085 Q0 0.05 -0.09 0.075 Z" fill="#9a9ca3"/>
    <rect x="-0.07" y="0.13" width="0.14" height="0.14" fill="#1f1f22"/>
  </g></g>`
// The head icon at the top of a ladies' board: a profile with a bun, in a black disc.
const headIcon = (cx, cy) => `<g transform="translate(${cx} ${cy})">
  <circle r="0.042" fill="#111"/>
  <circle cx="0.006" cy="-0.006" r="0.019" fill="#f6f4ee"/>
  <path d="M0.0 0.01 L0.012 0.01 L0.016 0.034 L-0.006 0.034 Z" fill="#f6f4ee"/>
  <circle cx="-0.022" cy="0.0" r="0.009" fill="#f6f4ee"/></g>`
const LB_W = 0.5
const ladiesBoard = (y, rows) => `<g transform="translate(${X(y)} ${Y(Lo.DOOR_TOP - 0.29)})">
  <rect width="${LB_W}" height="0.6" rx="0.02" fill="#f6f4ee" stroke="#333" stroke-width="0.007"/>
  ${headIcon(LB_W / 2, 0.06)}
  ${rows.map(([big, small], i) => `<line x1="0" y1="${0.12 + i * 0.16}" x2="${LB_W}" y2="${0.12 + i * 0.16}" stroke="#333" stroke-width="0.004"/>
    <text x="${LB_W / 2}" y="${0.175 + i * 0.16}" font-size="${i === 2 ? 0.028 : 0.033}" text-anchor="middle" ${i === 2 ? font : deva} fill="#111">${big}</text>
    <text x="${LB_W / 2}" y="${0.23 + i * 0.16}" font-size="0.022" text-anchor="middle" ${i === 2 ? font : deva} font-weight="normal" fill="#222">${small}</text>`).join('')}</g>`
const LUGGAGE_LINES = ['<tspan textLength="0.35" lengthAdjust="spacingAndGlyphs">सामानाचा डबा</tspan>', '<tspan textLength="0.35" lengthAdjust="spacingAndGlyphs">सामान का डिब्बा</tspan>', '<tspan textLength="0.35" lengthAdjust="spacingAndGlyphs">LUGGAGE COMPARTMENT</tspan>']
const SECOND = ['द्वितीय श्रेणी', 'दूसरा दर्जा', 'SECOND CLASS'], FIRST = ['प्रथम श्रेणी', 'पहला दर्जा', 'FIRST CLASS']
const signs = (d, n, lines) => [signLeft(d), signRight(d)].map((y) => mark(y, n) + classBoard(y, lines)).join('')
// Ladies: plate and oval portrait on the left panel, plate and board on the right (from photos).
const ladies = (d, n, rows) => mark(signLeft(d), n) + portrait(signLeft(d)) + mark(signRight(d), n) + ladiesBoard(d + Lo.DOOR_W / 2 + 0.06, rows)
const LADIES = {
  first24: [['प्रथम श्रेणी', '२४ तास फक्त स्त्रियांसाठी'], ['पहला दर्जा', '२४ घंटे केवल महिलाओं के लिए'], ['FIRST CLASS', '24 HOURS LADIES ONLY']],
  second: [['द्वितीय श्रेणी - फक्त स्त्रियांसाठी', 'सकाळी ७ ते रात्री ११ पर्यंत'], ['दूसरा दर्जा - केवल महिलाओं के लिए', 'सुबह ७ से रात्रि ११ तक'], ['SECOND CLASS FOR LADIES ONLY', 'FROM 7 AM TO 11 PM']],
  first: [['प्रथम श्रेणी - फक्त स्त्रियांसाठी', 'सकाळी ५:३० ते रात्री ११ पर्यंत'], ['पहला दर्जा - केवल महिलाओं के लिए', 'सुबह ५:३० से रात्रि ११ तक'], ['FIRST CLASS FOR LADIES ONLY', '5:30 AM TO 11:00 PM']],
}
// An AC local has no classes: only its ladies' and divyangjan compartments are marked,
// with no class plate, and the ladies' board names no class or hours.
const AC_LADIES = [['वातानुकूलित', 'फक्त स्त्रियांसाठी'], ['वातानुकूलित', 'केवल महिलाओं के लिए'], ['AIR CONDITIONED', 'FOR LADIES ONLY']]
const AC_STYLES = {
  disabled: (d) => boards(signLeft(d), ['icons', RESERVED, PREGNANCY]) + boards(signRight(d), ['icons', ACT]),
  'ladies-second': (d) => portrait(signLeft(d)) + ladiesBoard(d + Lo.DOOR_W / 2 + 0.06, AC_LADIES),
}
// Styles, in style-number order: 0 second, 1 first, 2 disabled, 3 ladies second (green),
// 4 ladies first 24 h (red), 5 second violet, 6 ladies first (blue), 7 senior citizens,
// 8 luggage compartment (plain panels; the board beside the door says so).
const STYLES = {
  second: (d) => signs(d, 2, SECOND),
  first: (d) => signs(d, 1, FIRST),
  disabled,
  'ladies-second': (d) => ladies(d, 2, LADIES.second),
  'ladies-first24': (d) => ladies(d, 1, LADIES.first24),
  'second-violet': (d) => signs(d, 2, SECOND),
  'ladies-first': (d) => ladies(d, 1, LADIES.first),
  senior,
  luggage: (d) => [signLeft(d), signRight(d)].map((y) => mark(y, 2) + classBoard(y, LUGGAGE_LINES)).join(''),
}
// Art common to every style: the flag by the middle door.
const common = (S) => flag(S.m > 0 ? S.DOORS[Lo.DOORS.length - 2] + Lo.DOOR_W / 2 + PW + 0.1 : S.DOORS[Lo.DOORS.length - 2] - Lo.DOOR_W / 2 - PW - 0.3, 3.12)
// The AC coach has no classes (#153): only its ladies' and divyangjan doors are marked (AC_STYLES).
const styleArt = (k, f) => (AC ? AC_STYLES[k] : f)
const art = Object.fromEntries(Object.entries(STYLES).map(([k, f]) => {
  const g = styleArt(k, f)
  return [k, svg(SIDES.map((S, i) => `${sideAt(i)}${common(S)}${g ? S.DOORS.map(g).join('') : ''}</g>`).join(''), 'transparent')]
}))
// Each door's neighbourhood, one channel per door: where its style's art applies.
const areas = svg(SIDES.map((S, k) => `${sideAt(k)}
  ${S.DOORS.map((d, i) => rect(d - Lo.DOOR_W / 2 - PW - 0.1, d + Lo.DOOR_W / 2 + PW + 0.1, Lo.BAND[1], Lo.LINE[0], `fill="rgb(255,${Math.round(((i + 1) * 255) / 4)},0)"`)).join('')}
</g>`).join(''), '#000', true)

// --- signs: the sim's copy of the art, one tile per style -------------------
// A style's art is the same around every door, on either side, so the sim needs only one
// door's neighbourhood per style: tile i (style number) of a 3 x 3 grid, the door centred,
// spanning that door's area. livery.json says where each door is in the atlas, so the
// livery shader finds a pixel's door, then reads the tile of that door's style.
const SIGN = { W: 2048, TW: Lo.DOOR_W + 2 * PW + 0.2, Z: [Lo.BAND[1], Lo.LINE[0]] }
const signsSvg = (() => {
  const cell = SIGN.W / 3, th = SIGN.Z[1] - SIGN.Z[0]
  const tiles = Object.entries(STYLES).map(([k, f], i) => {
    const g = styleArt(k, f)
    return `<g transform="translate(${(i % 3) * cell} ${Math.floor(i / 3) * cell}) scale(${cell / SIGN.TW} ${cell / th}) translate(${-(Lo.L / 2 - SIGN.TW / 2)} ${-Y(SIGN.Z[1])})">${g ? g(0) : ''}</g>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIGN.W}" height="${SIGN.W}" viewBox="0 0 ${SIGN.W} ${SIGN.W}">${tiles.join('')}</svg>`
})()
const liveryInfo = {
  about: 'For the livery shader (src/scene/coach-livery.ts): the atlas is right side, left side, roof, top down; a side spans the coach length L across and Z1 (top) to Z0 down. WIN_LO, CANT: heights (m) where the saloon lining changes colour. doorX: each door\'s centre per side in metres from the side\'s left edge, door i the same physical door on both sides. Sign tiles (signs.png): style i at cell (i % 3, floor(i / 3)) of a 3 x 3 grid, the door centred, TW metres across, Z[0] to Z[1] high.',
  L: Lo.L, W: T.W, SIDE_H: T.SIDE_H, ROOF_H: T.ROOF_H, Z0: T.Z0, Z1: T.Z1,
  WIN_LO: Lo.WIN_LO, CANT: Lo.CANT,   // the saloon lining's colour changes at these heights
  doorX: SIDES.map((S) => S.DOORS.map((d) => Math.round(X(d) * 1e4) / 1e4)),
  signs: { TW: Math.round(SIGN.TW * 1e4) / 1e4, Z: SIGN.Z },
}

// --- detail: brightness multiplier (seams, rivets, grilles, dirt) -----------
const detailSide = (S) => {
const doorEnds = S.DOORS.flatMap((d) => [d - Lo.DOOR_W / 2, d + Lo.DOOR_W / 2])
const streaks = S.WINDOWS.flatMap((y) => [y - S.winW(y) / 2 + 0.06, y + S.winW(y) / 2 - 0.06]).map((y, i) =>
  `<rect x="${X(y - 0.05)}" y="${Y(Lo.WIN_LO)}" width="0.1" height="${0.6 + (i % 3) * 0.25}" fill="url(#streak)"/>`).join('')
const seams = [...doorEnds.map((y, i) => y + (i % 2 ? 0.14 : -0.14)), -Lo.L / 2 + 0.25, Lo.L / 2 - 0.25]
  .map((y) => rect(y - 0.006, y + 0.006, Lo.FLOOR, Lo.CANT, 'fill="#000" opacity="0.35"')).join('')
const rivets = [1.12, 3.18].map((z) => Array.from({ length: Math.floor(Lo.L / 0.16) }, (_, i) =>
  `<circle cx="${0.08 + i * 0.16}" cy="${Y(z)}" r="0.009" fill="#000" opacity="0.3"/>`).join('')).join('')
// The single door (equipment room or cab) sits recessed: its outline is a dark gap with a rounded top.
const equipDoor = S.SINGLE_DOOR ? (() => {
  const [c, w] = S.SINGLE_DOOR, z0 = Lo.FLOOR - 0.04, z1 = Lo.DOOR_TOP - 0.02
  return `<rect x="${X(c - w / 2)}" y="${Y(z1)}" width="${w}" height="${z1 - z0}" rx="0.09" fill="none" stroke="#1a1712" stroke-width="0.018" opacity="0.85"/>
  <rect x="${X(c - w / 2) + 0.06}" y="${Y(z1) + 0.06}" width="${w - 0.12}" height="${z1 - z0 - 0.12}" rx="0.06" fill="none" stroke="#000" stroke-width="0.006" opacity="0.25"/>`
})() : ''
return `<rect x="0" y="0" width="${Lo.L}" height="${ZS}" filter="url(#dirt)" opacity="0.6"/>
  <rect x="0" y="0" width="${Lo.L}" height="${ZS}" filter="url(#fine)" opacity="0.5"/>
  <rect x="0" y="${Y(1.9)}" width="${Lo.L}" height="${1.9 - T.Z0}" fill="url(#low)"/>
  ${streaks}${seams}${rivets}${equipDoor}
  ${AC ? '' : S.WINDOWS.map((y) => `${win(y, 0, S.winW(y))} fill="url(#mesh)"/>`).join('')}`
}
const detail = svg(`<defs>
  <filter id="dirt" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.004 0.012" numOctaves="4" seed="7"/>
    <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.9 0.55"/></filter>
  <filter id="fine" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="3"/>
    <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -0.5 0.3"/></filter>
  <linearGradient id="low" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#2e261c" stop-opacity="0.3"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>
  <linearGradient id="streak" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a2f22" stop-opacity="0.18"/><stop offset="1" stop-color="#3a2f22" stop-opacity="0"/></linearGradient>
  <!-- The corrugated roof: fine ribs along the coach, 0.1 m apart, lit on one flank. -->
  <linearGradient id="ribshade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.5"/><stop offset="0.45" stop-color="#fff" stop-opacity="0"/><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/></linearGradient>
  <pattern id="rib" width="1" height="0.1" patternUnits="userSpaceOnUse"><rect width="1" height="0.1" fill="url(#ribshade)"/></pattern>
  <pattern id="mesh" width="0.045" height="0.03" patternUnits="userSpaceOnUse">
    <rect width="0.045" height="0.03" fill="#2a2a2a"/><path d="M0 0.015 L0.0225 0 L0.045 0.015 L0.0225 0.03 Z" fill="none" stroke="#8a8a85" stroke-width="0.006"/></pattern>
</defs>
<rect width="${W}" height="${H}" fill="#f2f2f2"/>
${SIDES.map((S, k) => `${sideAt(k)}${detailSide(S)}</g>`).join('')}
${roofOpen}
  <rect x="0" y="0" width="${Lo.L}" height="${2 * Lo.HW}" fill="#b5b0a6"/>
  <rect x="0" y="0" width="${Lo.L}" height="${2 * Lo.HW}" filter="url(#dirt)"/>
  <rect x="0" y="0" width="${Lo.L}" height="${2 * Lo.HW}" fill="url(#rib)" opacity="0.55"/>
  ${Array.from({ length: 30 }, (_, i) => `<rect x="${i * 0.8}" y="0" width="0.008" height="${2 * Lo.HW}" fill="#000" opacity="0.25"/>`).join('')}
  ${Lo.EQUIP ? `<rect x="${X(Lo.EQUIP[0] + 0.3)}" y="0.55" width="${Lo.EQUIP[1] - Lo.EQUIP[0] - 0.3}" height="${2 * Lo.HW - 1.1}" fill="#3e3d3b"/>` : ''}
</g>`, '#ebebeb')

const PANEL_W = Lo.PANEL_W
// The violet second-class shape: a parallelogram round the whole door, from
// the band up to the roof line, both sides leaning the same way (from photos).
const SWOOSH_HALF = 1.2, SWOOSH_LEAN = 0.24 // half width at mid height (m); lean per metre of height
const swoosh = (d) => {
  const z0 = Lo.BAND[1], z1 = Lo.LINE[0], zm = (z0 + z1) / 2
  const at = (z, side) => X(d + side * SWOOSH_HALF + (z - zm) * SWOOSH_LEAN)
  return `${at(z0, -1)},${Y(z0)} ${at(z0, 1)},${Y(z0)} ${at(z1, 1)},${Y(z1)} ${at(z1, -1)},${Y(z1)}`
}
const doorId = (i) => Math.round(((i + 1) * 255) / 4)
const doors = svg(SIDES.map((S, k) => `${sideAt(k)}
  ${S.DOORS.map((d, i) => `<polygon points="${swoosh(d)}" fill="rgb(0,${doorId(i)},255)"/>`).join('')}
  ${S.DOORS.map((d, i) => [d - Lo.DOOR_W / 2 - PANEL_W, d + Lo.DOOR_W / 2].map((y0) =>
    rect(y0, y0 + PANEL_W, Lo.BAND[1], Lo.LINE[0], `fill="rgb(255,${doorId(i)},255)"`)).join('')).join('')}
  ${S.DOORS.map((d, i) => [d - Lo.DOOR_W / 2 - PANEL_W, d + Lo.DOOR_W / 2].map((y0) =>
    rect(y0, y0 + PANEL_W, Lo.BAND[0], Lo.BAND[1], `fill="rgb(128,${doorId(i)},0)"`)).join('')).join('')}
</g>`).join(''), '#000', true)

// A cab coach's destination displays: amber LED dots on black, 512 x 96. The default
// service; the sim draws its own per service onto the same materials.
const DW = 512, DH = 96
const led = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${DW}" height="${DH}" viewBox="0 0 ${DW} ${DH}">
<defs><pattern id="dots" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="2.2" fill="#ffa21f"/></pattern></defs>
<rect width="${DW}" height="${DH}" fill="#060504"/>${body}</svg>`
const ledText = (x, str, size, anchor, family) =>
  `<text x="${x}" y="${DH / 2}" dominant-baseline="central" text-anchor="${anchor}" font-size="${size}" ${family} fill="url(#dots)">${str}</text>`
// --- ads: made-up brands on vinyl, between the band and the windows (clips 20, 32, 39) and,
// on a motor coach, one big poster over the equipment room's violet panel (6018B). Its own
// layer: coach.py puts each poster on a thin panel of its own (object 'ads', material 'ads'),
// so the sim shows or hides them per coach, or swaps the image, and the livery stays clean.
const AD_Z = [Lo.BAND[1] - 0.02, Lo.WIN_LO - 0.03]
const D = deva, F = font
// Each poster is drawn on a 400 x 100 board and fitted into its slot.
const POSTERS = [
  { bg: '#16285a', body: `<g fill="#0e1c40">${[[20, 40, 30], [55, 25, 45], [95, 50, 28], [130, 30, 40]].map(([x, w, h]) => `<rect x="${x}" y="${100 - h * 2}" width="${w}" height="${h * 2}"/>`).join('')}</g>
      <g fill="#f5c542">${[30, 40, 65, 75, 105, 140, 150].map((x, i) => `<rect x="${x}" y="${50 + (i % 3) * 12}" width="5" height="6"/>`).join('')}</g>
      <text x="190" y="42" font-size="34" fill="#f5c542" ${F}>SAPNA HEIGHTS</text>
      <text x="190" y="66" font-size="17" fill="#fff" ${F}>1 &amp; 2 BHK · VIRAR WEST</text>
      <text x="190" y="88" font-size="16" fill="#f5c542" ${D}>बुकिंग सुरू · स्टेशनपासून ५ मिनिटे</text>` },
  { bg: '#b5121b', body: `${[0, 1, 2].map((i) => `<path d="M${30 + i * 34} 25 q 20 30 -2 68 q -6 -40 2 -68" fill="${['#f9d71c', '#2e7d32', '#ff7043'][i]}"/>`).join('')}
      <text x="140" y="50" font-size="40" fill="#f9d71c" ${F}>BINDU MASALE</text>
      <text x="142" y="82" font-size="24" fill="#fff" ${D}>घरचा स्वाद, रोज</text>` },
  { bg: '#00838f', body: `<path d="M0 78 q 25 -18 50 0 t 50 0 t 50 0 t 50 0 V100 H0Z" fill="#4dd0e1"/>
      <text x="20" y="48" font-size="40" fill="#fff" ${F}>lehar</text><text x="128" y="48" font-size="18" fill="#b2ebf2" ${F}>MOBILE</text>
      <text x="215" y="42" font-size="20" fill="#fff" ${F}>Unlimited calls</text>
      <text x="215" y="80" font-size="40" fill="#ffeb3b" ${F}>₹199</text><text x="318" y="80" font-size="16" fill="#fff" ${F}>/ month</text>` },
  { bg: '#fdf6e3', body: `<rect width="400" height="22" fill="#c62828"/><rect y="88" width="400" height="12" fill="#c62828"/>
      <text x="200" y="17" font-size="14" fill="#fff" text-anchor="middle" ${F}>ADMISSIONS OPEN 2027</text>
      <circle cx="48" cy="55" r="26" fill="#c62828"/><text x="48" y="64" font-size="26" fill="#fff" text-anchor="middle" ${F}>S</text>
      <text x="90" y="56" font-size="32" fill="#1a1a1a" ${F}>SHIKHAR CLASSES</text>
      <text x="92" y="80" font-size="15" fill="#c62828" ${F}>JEE · NEET · FOUNDATION · Dahisar | Bhayandar</text>` },
  { bg: '#ffffff', body: `${['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'].map((c, i) => `<rect x="${12 + i * 26}" y="18" width="22" height="64" rx="4" fill="${c}"/>`).join('')}
      <text x="180" y="50" font-size="30" fill="#3949ab" ${F}>RANGOLI</text><text x="330" y="50" font-size="18" fill="#e53935" ${F}>PAINTS</text>
      <text x="182" y="80" font-size="22" fill="#333" ${D}>रंग भरा, घर सजा</text>` },
  { bg: '#4a148c', body: `<rect x="24" y="12" width="44" height="76" rx="8" fill="#ede7f6"/><rect x="32" y="24" width="28" height="28" fill="#4a148c"/>
      <g fill="#ede7f6">${[0, 1, 2, 3].map((i) => `<rect x="${35 + (i % 2) * 13}" y="${27 + Math.floor(i / 2) * 13}" width="9" height="9"/>`).join('')}</g>
      <text x="92" y="48" font-size="38" fill="#ffd54f" ${F}>TURANT PAY</text>
      <text x="94" y="80" font-size="22" fill="#fff" ${F}>Scan. Pay. Done.</text>` },
  { bg: '#1b5e20', body: `<ellipse cx="58" cy="70" rx="38" ry="12" fill="#0d3b12"/><rect x="22" y="34" width="72" height="36" rx="6" fill="#a5d6a7"/><rect x="18" y="26" width="80" height="14" rx="5" fill="#ffd600"/>
      <text x="120" y="50" font-size="38" fill="#ffd600" ${F}>SUKOON</text><text x="290" y="50" font-size="22" fill="#fff" ${F}>BALM</text>
      <text x="122" y="82" font-size="22" fill="#fff" ${D}>सिरदर्द? सुकून!</text>` },
  { bg: '#ef6c00', body: `<path d="M24 36 h56 l-6 46 h-44 z" fill="#fff3e0"/><path d="M80 46 q 18 4 0 22" stroke="#fff3e0" stroke-width="6" fill="none"/>
      <path d="M38 30 q 6 -10 0 -20 M54 30 q 6 -10 0 -20" stroke="#fff3e0" stroke-width="3" fill="none"/>
      <text x="112" y="52" font-size="38" fill="#fff" ${F}>CHAI CHAKRA</text>
      <text x="114" y="82" font-size="22" fill="#4e2600" ${D}>कटिंग, कधीही · ₹15</text>` },
]
// Squeeze any line that would run past the board's edge (widths estimated per glyph).
const fit = (body) => body.replace(/<text x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"([^>]*)>([^<]*)<\/text>/g, (all, x, y, size, rest, str) => {
  if (rest.includes('text-anchor')) return all
  const plain = str.replace(/&amp;/g, '&'), est = [...plain].length * size * (/[\u0900-\u097f]/.test(plain) ? 0.5 : 0.66)
  const room = 392 - x
  return est <= room ? all : `<text x="${x}" y="${y}" font-size="${size}"${rest} textLength="${room}" lengthAdjust="spacingAndGlyphs">${str}</text>`
})
const poster = (k, y0, y1, z0, z1) => {
  const p = { ...POSTERS[k % POSTERS.length] }
  p.body = fit(p.body)
  return `${rect(y0, y1, z0, z1, `fill="${p.bg}"`)}<svg x="${X(y0)}" y="${Y(z1)}" width="${y1 - y0}" height="${z1 - z0}" viewBox="0 0 400 100" preserveAspectRatio="xMidYMid meet" overflow="hidden">${p.body}</svg>
    ${rect(y0, y1, z1 - 0.012, z1, 'fill="#000" fill-opacity="0.25"')}`
}
const AD_PANELS = []      // written to ads.json: coach.py builds a panel for each
const adsSide = (S, side) => {
  const put = (k, y0, y1, z0, z1) => (AD_PANELS.push({ side, y0, y1, z0, z1 }), poster(k, y0, y1, z0, z1))
  // What the posters keep clear of: the door panels and their signs, the coach ends, a
  // single door, the cab and the equipment room.
  const span = (a, b) => [Math.min(a, b), Math.max(a, b)]
  const busy = S.DOORS.map((d) => [d - Lo.DOOR_W / 2 - PW - 0.1, d + Lo.DOOR_W / 2 + PW + 0.1])
  busy.push([-Lo.L / 2, -Lo.L / 2 + 0.3], [Lo.L / 2 - 0.3, Lo.L / 2])
  if (S.SINGLE_DOOR) busy.push([S.SINGLE_DOOR[0] - S.SINGLE_DOOR[1] / 2 - 0.15, S.SINGLE_DOOR[0] + S.SINGLE_DOOR[1] / 2 + 0.15])
  if (Lo.CAB) busy.push(span(S.at(Lo.CAB[0]), S.at(Lo.CAB[1])))
  if (Lo.EQUIP) busy.push(span(S.at(Lo.EQUIP[0]), S.at(Lo.EQUIP[1])))
  busy.sort((a, b) => a[0] - b[0])
  let out = '', k = side * 3, edge = -Lo.L / 2
  for (const [a, b] of busy) {
    if (a - edge >= 1.4) {
      const w = Math.min(a - edge - 0.2, 3.2), c = (a + edge) / 2
      out += put(k++, c - w / 2, c + w / 2, AD_Z[0], AD_Z[1])
    }
    edge = Math.max(edge, b)
  }
  if (S.EQUIP_PANEL) {        // the big one, clear of the single door
    const [y0, y1] = span(S.at(Lo.EQUIP[1]) , S.SINGLE_DOOR[0] + Math.sign(S.m) * (S.SINGLE_DOOR[1] / 2 + 0.1))
    out += put(side + 1, y0 + 0.15, y1 - 0.05, Lo.BAND[1] - 0.17, Lo.LINE[0] - 0.12)
  }
  return out
}
// The AC coach runs wrapped in one advertiser's art, as WR's AC rakes do (#153): from the
// body's foot to the cant band, round the doors (left plain) and through the windows, with
// the railway's lettering in white over it. A made-up brand. coach.py builds the wrap as
// panels between the doors with the windows cut out ('wrap' in ads.json).
const WRAP = { bg: '#101418', z0: Lo.FLOOR + 0.02, z1: () => Lo.LINE[0] }
const wrapBoard = (y0, y1, z0, z1, big) => `<svg x="${X(y0)}" y="${Y(z1)}" width="${y1 - y0}" height="${z1 - z0}" viewBox="0 0 400 100" preserveAspectRatio="xMidYMid meet" overflow="hidden">
  <circle cx="${big ? 60 : 200}" cy="${big ? 50 : 30}" r="${big ? 34 : 18}" fill="#ffb300"/><path d="M${big ? 42 : 191} ${big ? 52 : 31} q ${big ? 18 : 9} ${big ? -30 : -15} ${big ? 36 : 18} 0" stroke="#101418" stroke-width="${big ? 7 : 4}" fill="none"/>
  ${big ? `<text x="112" y="50" font-size="40" fill="#fff" ${font}>SURYA</text><text x="252" y="50" font-size="40" fill="#ffb300" ${font}>SOLAR</text>
  <text x="114" y="76" font-size="15" fill="#fff" ${font}>ROOFTOP POWER · SAVE ON EVERY BILL</text>
  <text x="114" y="94" font-size="13" fill="#ffb300" ${deva}>घराच्या छतावर वीज · आजच संपर्क करा</text>`
    : `<text x="200" y="70" font-size="22" fill="#fff" text-anchor="middle" ${font}>SURYA SOLAR</text><text x="200" y="90" font-size="12" fill="#ffb300" text-anchor="middle" ${font}>1800 000 0000</text>`}</svg>`
const wrapSide = (S, side) => {
  const z1 = WRAP.z1(), x0 = -Lo.L / 2 + 0.08, x1 = Lo.L / 2 - 0.08
  AD_PANELS.push({ side, y0: x0, y1: x1, z0: WRAP.z0, z1, wrap: 1 })
  // A board in each bay between doors, under its window: the brand where there is room, its mark where not.
  const gaps = S.DOORS.map((d) => [d - Lo.DOOR_W / 2, d + Lo.DOOR_W / 2])
  if (S.SINGLE_DOOR) gaps.push([S.SINGLE_DOOR[0] - S.SINGLE_DOOR[1] / 2 - 0.03, S.SINGLE_DOOR[0] + S.SINGLE_DOOR[1] / 2 + 0.03])
  if (Lo.CAB) gaps.push([Math.min(S.at(Lo.CAB[0]), S.at(Lo.CAB[1])), Math.max(S.at(Lo.CAB[0]), S.at(Lo.CAB[1]))])
  const stops = [x0, ...gaps.sort((a, b) => a[0] - b[0]).flat(), x1]
  let boards = ''
  for (let i = 0; i < stops.length; i += 2) {
    const [a, b] = [stops[i], stops[i + 1]], w = b - a
    if (w > 0.6) boards += wrapBoard(a + 0.1, b - 0.1, WRAP.z0 + 0.14, Lo.WIN_LO - 0.04, w > 2.8)
  }
  const wr = `${font} fill="#fff"`
  return `${rect(x0, x1, WRAP.z0, z1, `fill="${WRAP.bg}"`)}${boards}
  ${textc(S.at(0 + SH), z1 - 0.12, 0.11, 'WESTERN RAILWAY', wr)}
  ${textc(S.at(5.2 + SH), z1 - 0.12, 0.1, 'AIR CONDITIONED', wr)}
  ${textc(S.at(-5.2 + SH), z1 - 0.12, 0.15, 'वातानुकूलित', `${deva} fill="#fff"`)}
  ${textc(S.at(NUM_AT), z1 - 0.12, 0.1, Lo.NUMBER ?? '', wr)}`
}
const ads = svg(SIDES.map((S, i) => `${sideAt(i)}${AC ? wrapSide(S, i) : adsSide(S, i)}</g>`).join(''), 'transparent')

// Signs inside the saloon (#179): one 256 px tile each in a 4 x 2 atlas, our own wording
// and drawing, Marathi or Hindi over English, no emblem. interior.py maps its sign plates
// onto the tiles by index (INSIDE_TILES there).
const IN = { W: 1024, H: 512, T: 256 }
const inTile = (i, body) => `<g transform="translate(${(i % 4) * IN.T},${Math.floor(i / 4) * IN.T})">
  <rect x="6" y="6" width="244" height="244" rx="10" fill="#f3f1ea" stroke="#30302e" stroke-width="5"/>${body}</g>`
const inText = (y, size, str, attrs = font) => `<text x="128" y="${y}" font-size="${size}" text-anchor="middle" fill="#1f1f1e" ${attrs}>${str}</text>`
const band = (fill, label, size = 30) => `<rect x="9" y="9" width="238" height="66" rx="7" fill="${fill}"/><text x="128" y="${42 + size * 0.36}" font-size="${size}" text-anchor="middle" fill="#fff" ${font}>${label}</text>`
const insideSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${IN.W}" height="${IN.H}" viewBox="0 0 ${IN.W} ${IN.H}">
${inTile(0, `${inText(118, 96, 'I')}${inText(172, 36, 'प्रथम श्रेणी', deva)}${inText(220, 30, 'FIRST CLASS')}`)}
${inTile(1, `${inText(118, 96, 'II')}${inText(172, 36, 'द्वितीय श्रेणी', deva)}${inText(220, 28, 'SECOND CLASS')}`)}
${inTile(2, `${band('#b0246e', 'LADIES')}${inText(150, 44, 'महिला', deva)}${inText(210, 24, 'WOMEN ONLY')}`)}
${inTile(3, `${band('#2f6f3e', 'SENIOR', 34)}${inText(150, 34, 'वरिष्ठ नागरिक', deva)}${inText(208, 24, 'CITIZENS')}`)}
${inTile(4, `${band('#b3161a', 'ALARM', 36)}${inText(132, 26, 'आपात स्थिति में ही', deva)}${inText(164, 26, 'खींचें', deva)}${inText(200, 19, 'PULL ONLY IN AN')}${inText(226, 19, 'EMERGENCY')}`)}
${inTile(5, `<text x="72" y="70" font-size="30" text-anchor="middle" fill="#1f1f1e" ${deva}>पंखा</text><text x="184" y="70" font-size="30" text-anchor="middle" fill="#1f1f1e" ${deva}>बत्ती</text>
  <text x="72" y="108" font-size="24" text-anchor="middle" fill="#1f1f1e" ${font}>FAN</text><text x="184" y="108" font-size="24" text-anchor="middle" fill="#1f1f1e" ${font}>LIGHT</text>
  ${[72, 184].map((x) => `<rect x="${x - 26}" y="132" width="52" height="88" rx="8" fill="#5a5d60"/><rect x="${x - 14}" y="146" width="28" height="36" rx="4" fill="#e9e7e0"/>`).join('')}`)}
${inTile(6, `<circle cx="128" cy="104" r="70" fill="none" stroke="#b3161a" stroke-width="12"/><rect x="74" y="96" width="92" height="16" fill="#3a3a38"/><rect x="166" y="96" width="14" height="16" fill="#d0612a"/><line x1="78" y1="54" x2="178" y2="154" stroke="#b3161a" stroke-width="12"/>${inText(205, 28, 'धूम्रपान निषेध', deva)}${inText(236, 22, 'NO SMOKING')}`)}
${inTile(7, `${band('#2a5d9f', 'KEEP CLEAR', 28)}${inText(140, 28, 'दरवाज़े पर', deva)}${inText(174, 28, 'न लटकें', deva)}${inText(214, 19, 'DO NOT HANG OUT')}`)}
</svg>`

// The saloons' TV screens (#179): ads, as on the real ones, made-up brands only. A 2 x 2
// atlas of 16:9 slides; interior.py maps every screen onto slide 0 and the sim moves the
// texture on to the next slide every few seconds (coach-livery.ts, TV_SLIDE_S).
const TV = { W: 1024, H: 576, SW: 512, SH: 288 }
const slide = (i, bg, body) => `<g transform="translate(${(i % 2) * TV.SW},${Math.floor(i / 2) * TV.SH})"><rect width="${TV.SW}" height="${TV.SH}" fill="${bg}"/>${body}</g>`
const tvSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TV.W}" height="${TV.H}" viewBox="0 0 ${TV.W} ${TV.H}">
${slide(0, '#16285a', `<g fill="#0e1c40">${[[30, 60, 120], [100, 45, 170], [160, 70, 95], [240, 50, 140]].map(([x, w, h]) => `<rect x="${x}" y="${288 - h}" width="${w}" height="${h}"/>`).join('')}</g>
  <text x="256" y="92" font-size="52" text-anchor="middle" fill="#f5c542" ${font}>SAPNA HEIGHTS</text>
  <text x="256" y="138" font-size="26" text-anchor="middle" fill="#fff" ${font}>1 &amp; 2 BHK · VIRAR WEST</text>
  <text x="256" y="182" font-size="26" text-anchor="middle" fill="#f5c542" ${deva}>बुकिंग सुरू · स्टेशनपासून ५ मिनिटे</text>`)}
${slide(1, '#b5121b', `${[0, 1, 2].map((i) => `<path d="M${60 + i * 60} 70 q 34 52 -4 120 q -10 -70 4 -120" fill="${['#f9d71c', '#2e7d32', '#ff7043'][i]}"/>`).join('')}
  <text x="236" y="120" font-size="50" fill="#f9d71c" ${font}>BINDU</text><text x="236" y="172" font-size="50" fill="#f9d71c" ${font}>MASALE</text>
  <text x="256" y="250" font-size="28" text-anchor="middle" fill="#fff" ${deva}>घरचा स्वाद, रोज</text>`)}
${slide(2, '#14181f', `<circle cx="120" cy="144" r="62" fill="#ffb300"/><path d="M82 160 a 38 38 0 0 1 76 0" fill="none" stroke="#14181f" stroke-width="12"/>
  <text x="208" y="134" font-size="54" fill="#fff" ${font}>SURYA</text><text x="208" y="188" font-size="54" fill="#ffb300" ${font}>SOLAR</text>
  <text x="256" y="258" font-size="24" text-anchor="middle" fill="#ccc" ${font}>ROOFTOP POWER · 1800 000 0000</text>`)}
${slide(3, '#f4efe2', `<rect x="0" y="0" width="512" height="56" fill="#c62828"/><text x="256" y="40" font-size="30" text-anchor="middle" fill="#fff" ${font}>SHIKHAR CLASSES</text>
  <text x="256" y="128" font-size="44" text-anchor="middle" fill="#1a1a1a" ${font}>JEE · NEET · CET</text>
  <text x="256" y="182" font-size="30" text-anchor="middle" fill="#c62828" ${deva}>प्रवेश सुरू · अंधेरी · बोरिवली</text>
  <text x="256" y="244" font-size="24" text-anchor="middle" fill="#444" ${font}>NEW BATCHES FROM JUNE</text>`)}
</svg>`

const displays = Lo.CAB ? [
  ['display-left', led(ledText(DW / 2, 'CHURCHGATE', 66, 'middle', font))],
  ['display-right', led(ledText(18, '12', 70, 'start', font) + ledText(150, 'S', 70, 'middle', font) + ledText(DW - 14, 'चर्चगेट', 64, 'end', deva))],
] : []

;(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })
  for (const [name, s, transparent] of [['mask', mask, false], ['detail', detail, false], ['doors', doors, false], ['areas', areas, false], ...Object.keys(STYLES).map((k) => [`art-${k}`, art[k], true]), ['ads', ads, true]]) {
    fs.writeFileSync(path.join(dir, `${name}.svg`), s)
    await page.setContent(`<html><body style="margin:0;background:transparent">${s}</body></html>`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: path.join(dir, `${name}.png`), omitBackground: transparent, clip: { x: 0, y: 0, width: W, height: H } })
  }
  fs.writeFileSync(path.join(dir, 'signs.svg'), signsSvg)
  await page.setViewportSize({ width: SIGN.W, height: SIGN.W })
  await page.setContent(`<html><body style="margin:0;background:transparent">${signsSvg}</body></html>`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(dir, 'signs.png'), omitBackground: true, clip: { x: 0, y: 0, width: SIGN.W, height: SIGN.W } })
  fs.writeFileSync(path.join(dir, 'inside.svg'), insideSvg)
  await page.setViewportSize({ width: IN.W, height: IN.H })
  await page.setContent(`<html><body style="margin:0;background:transparent">${insideSvg}</body></html>`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(dir, 'inside.png'), omitBackground: true, clip: { x: 0, y: 0, width: IN.W, height: IN.H } })
  fs.writeFileSync(path.join(dir, 'tv.svg'), tvSvg)
  await page.setViewportSize({ width: TV.W, height: TV.H })
  await page.setContent(`<html><body style="margin:0">${tvSvg}</body></html>`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(dir, 'tv.png'), clip: { x: 0, y: 0, width: TV.W, height: TV.H } })
  fs.writeFileSync(path.join(dir, 'livery.json'), JSON.stringify(liveryInfo, null, 1) + '\n')
  for (const [name, s] of displays) {
    fs.writeFileSync(path.join(dir, `${name}.svg`), s)
    await page.setContent(`<html><body style="margin:0">${s}</body></html>`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: path.join(dir, `${name}.png`), clip: { x: 0, y: 0, width: DW, height: DH } })
  }
  fs.writeFileSync(path.join(dir, 'ads.json'), JSON.stringify(AD_PANELS.map((a) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, Math.round(v * 1000) / 1000]))), null, 1) + '\n')
  await browser.close()
  console.log('textures', W, 'x', H)
})()
