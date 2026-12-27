// The part of a person's card that says why their savings changed: the change and its largest source at rest, and one
// tap away a strip that walks from the savings before to the savings after, one kind of money at a time.
import { $, ICON, RM, el } from './core.js'
import { frame } from './lease.js'
import { dollars, labelOf, moneyAt, reason, signed, spanOf, strip, weeksOf } from './money.js'

// `open` is where the card remembers whether the list is out: it has to survive the card being built again on Back.
export function moneyCard(open, onShop) {
  const node = el('section', 'gain', `
    <button class="sum" data-back="money" aria-expanded="false" aria-controls="money-list">
      <b></b><i></i>${ICON.down}<em></em>
    </button>
    <div class="steps" id="money-list" role="group" aria-label="Money in and out"><div><ul></ul></div></div>`)
  const sum = $('.sum', node)
  const steps = $('.steps', node)
  const list = $('ul', node)
  const put = (selector, text) => {
    const at = $(selector, sum)
    if (at.textContent !== text) at.textContent = text
  }

  function show(out) {
    sum.setAttribute('aria-expanded', out)
    steps.inert = !out
    node.classList.toggle('out', out)
  }

  sum.onclick = () => {
    if (sum.disabled) return
    open.money = !open.money
    show(open.money)
    if (!open.money) return
    // On a short screen the list opens past the edge of the card, which then moves along with it.
    const sheet = node.closest('#sheet')
    const until = performance.now() + (RM ? 0 : 360)
    const follow = () => {
      if (!node.isConnected || !open.money) return
      const edge = sheet.getBoundingClientRect()
      const over = steps.getBoundingClientRect().bottom + 12 - edge.bottom
      const room = sum.getBoundingClientRect().top - edge.top - 8
      if (over > 0 && room > 0) sheet.scrollTop += Math.min(over, room)
      if (performance.now() < until) frame(follow)
    }
    frame(follow)
  }

  function row(kind, name, amount, a, b, shop) {
    const li = el('li', kind)
    const label = el('span')
    label.textContent = name
    if (shop) {
      const link = el('button', 'employer')
      link.textContent = shop.n
      link.dataset.back = 'money-shop'
      link.onclick = () => onShop(shop, link)
      label.append(link)
    }
    const track = el('i')
    track.style.setProperty('--from', `${a}%`)
    track.style.setProperty('--left', `${Math.min(a, b)}%`)
    track.style.setProperty('--wide', `${Math.abs(b - a)}%`)
    const value = el('b')
    value.textContent = amount
    li.append(label, track, value)
    return li
  }

  function draw(money) {
    const held = list.contains(document.activeElement)
    const { start, end, bars } = strip(money)
    const week = (tick) => `Saved, week ${((tick - 1) % 52) + 1}`
    list.replaceChildren(
      row('at', week(money.from - 1), dollars(money.before), start, start),
      ...money.lines.map((line, i) => row(line.amount > 0 ? 'more' : 'less', labelOf(line), signed(line.amount), ...bars[i], line.firm)),
      row('at', week(money.to), dollars(money.after), end, end),
    )
    if (held) ($('.employer', list) ?? sum).focus({ preventScroll: true })
  }

  let was = ''
  // t is the week on screen, k the newest reading at or before it, or the last one before the person left.
  return {
    node,
    update(town, h, k, t, version) {
      const weeks = weeksOf(spanOf(k), t)
      const now = `${version}|${k}|${weeks}`
      if (was === now) return
      was = now
      const money = moneyAt(town, h, k)
      node.hidden = money.state === 'first'
      if (node.hidden) return
      put('b', money.change ? signed(money.change) : 'No change')
      put('i', `in savings, ${weeks}`)
      put('em', reason(money, town))
      const more = money.state === 'ok' && money.lines.length > 0
      if (more) draw(money)
      if (!more && document.activeElement === sum) $('.shead .x', node.closest('#sheet'))?.focus({ preventScroll: true })
      sum.disabled = !more
      show(more && Boolean(open.money))
    },
  }
}
