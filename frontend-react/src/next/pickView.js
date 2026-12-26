// IslandApp handles both the living islands and their mode=2d map.
export function pickView(search) {
  const view = new URLSearchParams(search ?? '').get('view')
  return view === 'next' || view === 'classic' ? view : 'island'
}
