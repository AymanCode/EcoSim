// The one place that knows how the page shows its insides. Every check reads them from `window.__chk`:
// from the app through `window.__island` (its modules' exports, with `?check` in the address), and from the
// prototype through its globals.
import { nap } from './browser.mjs'

export const address = (url, hash) => {
  const at = new URL(url)
  if (at.searchParams.has('view')) at.searchParams.set('check', '')
  at.hash = hash
  return at.href
}

function install() {
  if (window.__chk) return []
  const shown = window.__island
  const places = shown ? [shown, ...Object.values(shown).filter((v) => v && typeof v === 'object')] : []
  const look = (name, fits = (v) => v != null) => {
    for (const p of places) if (name in p && fits(p[name])) return p[name]
  }
  const old = {
    Land: () => Land, Solid: () => Solid, Crowd: () => Crowd, City: () => City, Geo: () => Geo, GX: () => GX, T: () => T,
  }
  const get = (name) => {
    if (shown) return look(name) ?? shown[name.toLowerCase()]
    try {
      return old[name]()
    } catch {
      return undefined
    }
  }
  const live = (name, fits) => ((shown && (look(name + '_', fits) ?? look(name, fits))) || undefined) ?? window.__i?.[name]
  const eco = look('__eco') ?? window.__eco
  const town = get('T') ?? look('towns')?.get
  const isl = live('isl')
  const chk = {
    eco, isl, T: town,
    clock: eco?.clock,
    camp: look('camp') ?? window.__i?.camp ?? get('Crowd')?.camp,
    get view() { return live('view', (v) => typeof v === 'object' && 'zoom' in v) },
    get rest() { const r = live('rest'); return typeof r === 'function' ? r() : r },
    get flying() { return !!live('fly') },
    count: (id) => town(id).hh?.length ?? town(id).n,
    // Hold the clock at a week. The whole run counts as seen, so nothing waits for the newest week.
    week(t) {
      const c = eco.clock
      try { c.live = 259 } catch { /* the app may work this out by itself */ }
      c.set(t, true)
      c.on = false
    },
    // Choose how many people to draw, with the page's own buttons.
    size(n) {
      document.querySelector('#many').click()
      const b = document.querySelector(`#sizes [data-n="${n}"]`)
      if (!b) throw new Error('no button for ' + n + ' people')
      b.click()
    },
  }
  for (const name of ['Land', 'Solid', 'Crowd', 'City', 'Geo', 'GX']) chk[name] = get(name)
  const missing = ['eco', 'clock', 'isl', 'T', 'camp', 'view', 'rest', 'Land', 'Solid', 'Crowd', 'City', 'Geo', 'GX'].filter(
    (n) => chk[n] == null,
  )
  if (!missing.length) window.__chk = chk
  return missing
}

// Opens a view and waits until its island is drawn. Returns the page, what went wrong on it, and a way to close it.
export async function open(browser, url, hash, o = {}) {
  const context = await browser.newContext({
    viewport: { width: o.w || 390, height: o.h || 844 },
    deviceScaleFactor: o.d || 1,
    reducedMotion: o.still ? 'reduce' : 'no-preference',
  })
  const page = await context.newPage()
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error' && !/404 \(Not|ERR_INTERNET|ERR_NAME|ERR_CONNECTION/.test(m.text())) errors.push(m.text().slice(0, 300))
  })
  page.on('pageerror', (e) => errors.push(e.stack.slice(0, 500)))
  if (o.before) await page.addInitScript(o.before)
  await page.goto(address(url, hash))
  let missing = ['everything']
  for (let i = 0; i < 100; i++) {
    missing = await page.evaluate(install)
    if (!missing.length) break
    await nap(200)
  }
  if (missing.length) throw new Error(`The page does not show ${missing.join(', ')}. ${errors.join(' ')}`)
  return { page, errors, close: () => context.close() }
}

// Among several small islands nobody bumps into anything, so there `small` leaves that part out.
export const ready = (page, town, n, small = false) =>
  page.waitForFunction(
    ([town, n, small]) => {
      const I = window.__chk.isl[town]
      return I?.ready && I.a > 0.98 && I.folk?.length && (small || I.solid) && (!n || I.n === n)
    },
    [town, n || 0, small],
    { timeout: 45000, polling: 200 },
  )

// A town at a week with its people out and about, ready to be measured.
export async function settle(page, town, { n = 0, week = 110, wait } = {}) {
  await ready(page, town)
  await page.evaluate(([t, n]) => { window.__chk.week(t); if (n) window.__chk.size(n) }, [week, n])
  await ready(page, town, n)
  await nap(wait ?? (n > 1000 ? 6500 : 3500))
}
