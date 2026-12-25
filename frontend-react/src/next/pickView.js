// Which app the page opens: the new Run screen at ?view=next, the island at
// ?view=island, else the classic dashboard. The Run screen (src/next/) is the current UI; the classic
// dashboard (src/App.jsx) is frozen legacy UI, even though it is still the URL
// default.
export function pickView(search) {
  const view = new URLSearchParams(search ?? '').get('view')
  return view === 'next' || view === 'island' ? view : 'classic'
}
