/**
 * `pnpm bench [url ...]` — time whole frames in a fixed set of frozen views (#336).
 *
 * Watching the frame rate while a train runs measures a different view every
 * second, so a change could look like a win or a loss by where the train had
 * got to. Each view here is a train followed (or a Station looked down on) at
 * one sim time on one date in sunny weather, with the clock stopped, so it is
 * the same picture on every run; the page's `window.benchFrame`
 * (`src/scene/dev-bench.tsx`) times frames in it.
 *
 * Point it at a production build (`pnpm build && pnpm preview`; it adds the
 * `?bench` that turns the hooks on there, `bench-mode.ts`) or a dev server,
 * whose frames run slower and vary more. Needs Google Chrome, and opens a
 * window: a headless browser may draw without the GPU.
 *
 *   pnpm bench                                     the build on vite preview's 4173
 *   pnpm bench http://localhost:4173 http://localhost:4174
 *   pnpm bench --rounds 12 --frames 8 --views cab-station,platform --shots .sea-shots/bench
 *
 * Given two URLs (say main's build and a branch's, previewed from two
 * worktrees), it opens both and alternates between them round by round,
 * holding the page it is not timing, and gives B − A as the median of each
 * round's B over A: this machine's speed drifts by a fifth over seconds as
 * other work comes and goes, which a comparison of two whole runs takes for a
 * difference. The same build given twice came out within 2% on every view.
 *
 * Prints per view the median over rounds of each round's median frame time,
 * and the spread of the round medians (max − min, as a share of the median).
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'

type Focus =
  | { mode: 'follow'; trainId: string; view: string }
  | { mode: 'station'; stationId: string }

type View = { name: string; what: string; focus: Focus }

/** 2027-01-16, a Saturday, days since 1970 (IST): the trains below run where named on that day's timetable. */
const EPOCH_DAY = 20834
/** 08:30 IST. */
const SIM_T = 30600

const VIEWS: View[] = [
  { name: 'cab-mangroves', what: 'cab, Up fast over the Mahim creek mangroves', focus: { mode: 'follow', trainId: '94022', view: 'cab' } },
  { name: 'cab-station', what: 'cab, Down slow standing at Borivali', focus: { mode: 'follow', trainId: '90141', view: 'cab' } },
  { name: 'cab-throat', what: 'cab, Harbour train in the Bandra throat', focus: { mode: 'follow', trainId: '98719', view: 'cab' } },
  { name: 'platform', what: 'window onto the crowd at Borivali', focus: { mode: 'follow', trainId: '90141', view: 'window-left' } },
  { name: 'station-high', what: 'looking down on Andheri', focus: { mode: 'station', stationId: 'andheri' } },
]

type Result = { median: number; p90: number; calls: number; triangles: number; width: number; height: number }

function args() {
  const a = process.argv.slice(2)
  const urls: string[] = []
  let rounds = 8
  let frames = 8
  let shots: string | null = null
  let only: string[] | null = null
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--rounds') rounds = Number(a[++i])
    else if (a[i] === '--frames') frames = Number(a[++i])
    else if (a[i] === '--shots') shots = a[++i]
    else if (a[i] === '--views') only = a[++i].split(',')
    else urls.push(a[i])
  }
  if (!urls.length) urls.push('http://localhost:4173')
  // A production build offers the hooks only with ?bench (bench-mode.ts).
  for (let i = 0; i < urls.length; i++) {
    const u = new URL(urls[i])
    u.searchParams.set('bench', '')
    urls[i] = u.toString()
  }
  if (urls.length > 2) throw new Error('at most two URLs: one build, or two to compare')
  return { urls, rounds, frames, shots, only }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function open(page: Page, url: string) {
  // No tour over the scene.
  await page.addInitScript(() => localStorage.setItem('mumbai-local-sim:tour', JSON.stringify({ state: { seen: true }, version: 0 })))
  await page.goto(url)
  await page.waitForFunction(() => window.benchFrame && window.benchHold && window.setFocus && window.benchSettled?.(), null, { timeout: 180_000, polling: 500 })
}

/** Park the page on a view and wait until it has nothing left to load near the camera. */
async function show(page: Page, view: View) {
  await page.evaluate(
    ({ focus, day, t }) => {
      const clock = window.simClock!
      clock.speed = 0
      clock.epochDay = day
      clock.t = t
      window.weatherState!.choice = 'sunny'
      window.setFocus!(focus as Parameters<NonNullable<Window['setFocus']>>[0])
    },
    { focus: view.focus, day: EPOCH_DAY, t: SIM_T },
  )
  await sleep(6000)
  // Settled for two seconds running.
  let calm = 0
  for (let i = 0; i < 120 && calm < 4; i++) {
    calm = (await page.evaluate(() => window.benchSettled!())) ? calm + 1 : 0
    await sleep(500)
  }
  if (view.focus.mode === 'follow') {
    const id = view.focus.trainId
    const following = await page.evaluate((id) => document.body.innerText.toUpperCase().includes(`FOLLOWING ${id}`), id)
    if (!following) throw new Error(`${view.name}: train ${id} is not running at 08:30 on day ${EPOCH_DAY}; the timetable changed, pick another`)
  }
}

async function measure(page: Page, frames: number): Promise<Result> {
  await page.bringToFront()
  await page.evaluate(() => window.benchHold!(false))
  await sleep(300)
  return page.evaluate((n) => {
    const res = window.benchFrame!(n)
    window.benchHold!(true)
    return res
  }, frames)
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

async function main() {
  const { urls, rounds, frames, shots, only } = args()
  const views = only ? VIEWS.filter((v) => only.includes(v.name)) : VIEWS
  if (shots) mkdirSync(shots, { recursive: true })
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    // Chrome slows a page whose window is behind others or out of focus; the other page of a comparison always is.
    args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
  })
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 720 }, deviceScaleFactor: 2 })
    const pages = await Promise.all(urls.map(() => context.newPage()))
    for (let i = 0; i < pages.length; i++) await open(pages[i], urls[i])

    const rows: { view: View; per: { ms: number[]; last: Result }[]; ratios: number[] }[] = []
    for (const view of views) {
      for (const page of pages) {
        await page.evaluate(() => window.benchHold!(false))
        await show(page, view)
        await page.evaluate(() => window.benchHold!(true))
      }
      const per = pages.map(() => ({ ms: [] as number[], last: null as unknown as Result }))
      // B over A, round by round: drift slower than a round lands on both alike and cancels.
      const ratios: number[] = []
      for (let r = 0; r < rounds; r++) {
        // Alternate which goes first, so neither always follows the other.
        const order = pages.map((_, i) => i)
        if (r % 2) order.reverse()
        for (const i of order) {
          const res = await measure(pages[i], frames)
          per[i].ms.push(res.median)
          per[i].last = res
        }
        if (pages.length > 1) ratios.push(per[1].ms[r] / per[0].ms[r])
      }
      if (shots) for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: join(shots, `${view.name}-${i}.jpeg`), quality: 60 })
      rows.push({ view, per, ratios })
      const cells = per.map((p) => `${median(p.ms).toFixed(1)} ms`).join('  vs  ')
      console.error(`${view.name} (${view.what}): ${cells}`)
    }

    const first = rows[0]?.per[0].last
    console.log(`\n${urls.join('  vs  ')}\n${first?.width}×${first?.height} px, ${rounds} rounds × ${frames} frames, shadows redrawn every frame\n`)
    const head = ['view', ...urls.map((_, i) => (urls.length > 1 ? `${'AB'[i]} ms (spread)` : 'ms (spread)')), ...(urls.length > 1 ? ['B − A'] : []), 'calls', 'triangles']
    const table = rows.map(({ view, per, ratios }) => {
      const meds = per.map((p) => median(p.ms))
      const cells = per.map((p, i) => `${meds[i].toFixed(1)} (${((100 * (Math.max(...p.ms) - Math.min(...p.ms))) / meds[i]).toFixed(0)}%)`)
      const delta = urls.length > 1 ? [`${((median(ratios) - 1) * 100).toFixed(1)}%`] : []
      const last = per[0].last
      return [view.name, ...cells, ...delta, String(last.calls), `${(last.triangles / 1e6).toFixed(1)} M`]
    })
    const widths = head.map((h, c) => Math.max(h.length, ...table.map((r) => r[c].length)))
    const line = (r: string[]) => r.map((x, c) => (c === 0 ? x.padEnd(widths[c]) : x.padStart(widths[c]))).join('  ')
    console.log(line(head))
    for (const r of table) console.log(line(r))
  } finally {
    await browser.close()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
