/**
 * The shops' signboards (#116), drawn as SVG in our own lettering and rendered by
 * Chromium (playwright-core), Devanagari shaped by the system's Kohinoor Devanagari,
 * as the station kit's faces are. Each is a made-up shop: none is a real business.
 * The Marathi name leads, as Mumbai's shop boards must carry it, the English beside it.
 *
 *   signs.png    a board per tile, SIGN_W x SIGN_H px, COLS to a row
 *   signs.json   the tile grid and the names
 *
 * Usage: tsx scripts/facades/signs.ts <out dir>
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const out = path.resolve(process.argv[2] ?? 'public/models/facades')
mkdirSync(out, { recursive: true })

const SIGN_W = 512
const SIGN_H = 64
const COLS = 4
const LATIN = `font-family="Arial, Helvetica, sans-serif" font-weight="bold"`
const DEVA = `font-family="Kohinoor Devanagari, Devanagari Sangam MN, sans-serif" font-weight="700"`
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const fit = (x: number, y: number, size: number, maxW: number, s: string, font: string, fill: string, anchor = 'middle') =>
  `<text x="${x}" y="${y}" font-size="${size}" ${font} fill="${fill}" text-anchor="${anchor}" dominant-baseline="central" ` +
  `textLength="${maxW}" lengthAdjust="spacingAndGlyphs" data-fit="1">${esc(s)}</text>`

/** Made-up shops: Marathi, English. */
const SHOPS: [string, string][] = [
  ['श्री दत्त किराणा स्टोअर्स', 'SHREE DATTA KIRANA STORES'],
  ['नवरत्न मेडिकल', 'NAVRATNA MEDICAL'],
  ['साई प्रसाद हार्डवेअर', 'SAI PRASAD HARDWARE'],
  ['ओम टेलर्स', 'OM TAILORS'],
  ['जय भवानी स्वीट्स', 'JAI BHAVANI SWEETS'],
  ['प्रगती इलेक्ट्रिकल्स', 'PRAGATI ELECTRICALS'],
  ['स्मार्ट मोबाईल शॉपी', 'SMART MOBILE SHOPPE'],
  ['गणेश झेरॉक्स', 'GANESH XEROX'],
  ['शुभम फूटवेअर', 'SHUBHAM FOOTWEAR'],
  ['दृष्टी ऑप्टिशियन्स', 'DRISHTI OPTICIANS'],
  ['मंगल बेकरी', 'MANGAL BAKERY'],
  ['सह्याद्री उपहारगृह', 'SAHYADRI RESTAURANT'],
  ['रूपसंगम साडी सेंटर', 'ROOPSANGAM SAREE CENTRE'],
  ['चुडी महल', 'CHOODI MAHAL'],
  ['विद्या स्टेशनरी', 'VIDYA STATIONERY'],
  ['स्टाईल हेअर सलून', 'STYLE HAIR SALOON'],
  ['आरोग्य फार्मसी', 'AAROGYA PHARMACY'],
  ['सुरभी दूध केंद्र', 'SURABHI MILK CENTRE'],
  ['अन्नपूर्णा प्रोव्हिजन', 'ANNAPURNA PROVISION'],
  ['श्रीराम ज्वेलर्स', 'SHRIRAM JEWELLERS'],
  ['माऊली वडापाव', 'MAULI VADA PAV'],
  ['किरण इलेक्ट्रॉनिक्स', 'KIRAN ELECTRONICS'],
  ['सागर ड्रायक्लीनर्स', 'SAGAR DRY CLEANERS'],
  ['अमर ट्रेडर्स', 'AMAR TRADERS'],
  ['नीलम फॅशन', 'NEELAM FASHION'],
  ['पवन ऑटो पार्ट्स', 'PAVAN AUTO PARTS'],
  ['चैतन्य क्लिनिक', 'CHAITANYA CLINIC'],
  ['स्वाद पावभाजी', 'SWAAD PAV BHAJI'],
  ['गुरुकृपा भांडार', 'GURUKRUPA BHANDAR'],
  ['आशा फोटो स्टुडिओ', 'ASHA PHOTO STUDIO'],
  ['मयूर ग्लास अँड प्लायवुड', 'MAYUR GLASS & PLYWOOD'],
  ['प्रिया ब्युटी पार्लर', 'PRIYA BEAUTY PARLOUR'],
  ['सिद्धी पेंट्स', 'SIDDHI PAINTS'],
  ['जनता कापड दुकान', 'JANATA CLOTH STORES'],
  ['लक्ष्मी स्टील सेंटर', 'LAXMI STEEL CENTRE'],
  ['हरी ओम फरसाण', 'HARI OM FARSAN'],
  ['वैभव बुक डेपो', 'VAIBHAV BOOK DEPOT'],
  ['मोहिनी गिफ्ट्स', 'MOHINI GIFTS'],
  ['रेखा मसाले', 'REKHA MASALE'],
  ['अजिंक्य सायकल मार्ट', 'AJINKYA CYCLE MART'],
  ['सुयोग कॉम्प्युटर्स', 'SUYOG COMPUTERS'],
  ['कोकण मेवा', 'KOKAN MEWA'],
  ['पूजा भांडी भांडार', 'POOJA BHANDI BHANDAR'],
  ['नवजीवन लॉन्ड्री', 'NAVJEEVAN LAUNDRY'],
  ['आनंद वॉच कंपनी', 'ANAND WATCH CO.'],
  ['सरिता फ्लोअर मिल', 'SARITA FLOUR MILL'],
  ['ओमकार पान स्टॉल', 'OMKAR PAN STALL'],
  ['शिवम ट्रॅव्हल्स', 'SHIVAM TRAVELS'],
]
/** Board, lettering and its stripe: the bold colours of Mumbai's shop boards. */
const COLOURS: [string, string, string][] = [
  ['#c8261e', '#ffffff', '#f2c200'],
  ['#f2c200', '#b3201a', '#1a1a1a'],
  ['#1f5fae', '#ffffff', '#f2c200'],
  ['#2e7d3c', '#ffffff', '#ffffff'],
  ['#ffffff', '#c8261e', '#1f5fae'],
  ['#1a1a1a', '#f2c200', '#c8261e'],
  ['#e86a10', '#ffffff', '#1a1a1a'],
  ['#7a2a24', '#ffe9a8', '#ffe9a8'],
  ['#ffffff', '#14365e', '#c8261e'],
  ['#5a2d82', '#ffffff', '#f2c200'],
]

function board([mr, en]: [string, string], k: number) {
  const [bg, ink, stripe] = COLOURS[(k * 7) % COLOURS.length]
  const w = SIGN_W
  const h = SIGN_H
  const s = [
    `<rect width="${w}" height="${h}" fill="${bg}"/>`,
    `<rect y="${h - 5}" width="${w}" height="5" fill="${stripe}"/>`,
    `<rect width="${w}" height="3" fill="${stripe}" opacity="0.7"/>`,
  ]
  if (k % 3 === 0) {
    // Two lines: Marathi over English.
    s.push(fit(w / 2, h * 0.36, h * 0.46, w * 0.84, mr, DEVA, ink), fit(w / 2, h * 0.76, h * 0.26, w * 0.7, en, LATIN, ink))
  } else {
    // Side by side: the Marathi, a rule, the English.
    s.push(fit(w * 0.25, h * 0.48, h * 0.56, w * 0.44, mr, DEVA, ink), `<rect x="${w / 2 - 1}" y="${h * 0.2}" width="2" height="${h * 0.56}" fill="${ink}" opacity="0.6"/>`)
    s.push(fit(w * 0.75, h * 0.48, h * 0.34, w * 0.44, en, LATIN, ink))
  }
  return s.join('')
}

const rows = Math.ceil(SHOPS.length / COLS)
const W = SIGN_W * COLS
const H = SIGN_H * rows
const body = SHOPS.map((t, i) => `<g transform="translate(${(i % COLS) * SIGN_W},${Math.floor(i / COLS) * SIGN_H})">${board(t, i)}</g>`).join('')
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const page = await browser.newPage({ deviceScaleFactor: 1 })
await page.setViewportSize({ width: W, height: H })
await page.setContent(`<html><body style="margin:0;background:#000"><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg></body></html>`)
await page.evaluate(() => document.fonts.ready)
await page.evaluate(() => {
  for (const t of document.querySelectorAll<SVGTextElement>('text[data-fit]')) {
    const want = Number(t.getAttribute('textLength'))
    t.removeAttribute('textLength')
    if (t.getComputedTextLength() > want) t.setAttribute('textLength', String(want))
  }
})
await page.screenshot({ path: path.join(out, 'signs.png'), clip: { x: 0, y: 0, width: W, height: H } })
await browser.close()
writeFileSync(
  path.join(out, 'signs.json'),
  JSON.stringify({ _: 'Written by pnpm bake:facades (scripts/facades/signs.ts): a made-up shop per tile, tile i at column i % cols, row floor(i / cols) from the top left.', tileW: SIGN_W, tileH: SIGN_H, cols: COLS, rows, count: SHOPS.length, names: SHOPS.map(([, en]) => en) }, null, 1) + '\n',
)
console.log('SIGNS', `${W}x${H}`, SHOPS.length)
