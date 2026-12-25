// What Status says and offers in each state. One short sentence and the one thing that helps.
export function nameOf(towns) {
  const names = towns.map(town => town.name ?? town.label ?? 'Your town')
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export const isYearEnd = (week, weeks) => week >= weeks

// { state, who, says, act: [label, what it does] }, or null when there is nothing to say. `who` opens the sentence.
export function wordsFor(now) {
  const { state, name, many, week, weeks } = now
  if (now.ask) {
    return {
      state: 'ask', who: now.ask.name, act: [`Start ${now.ask.next}`, 'yes'], other: [`Stay with ${now.ask.name}`, 'no'],
      says: `will stop here if you start ${now.ask.next}, but you can still look back at ${now.ask.many ? 'them' : 'it'}.`,
    }
  }
  if (now.quiet) return null
  if (!now.here && state !== 'connecting') return null
  const it = many ? 'them' : 'it'
  switch (state) {
    case 'connecting': return { state, who: name, says: many ? 'are getting ready.' : 'is getting ready.', act: ['Cancel', 'end'], minor: true }
    case 'offline': return { state, who: name, says: 'can’t start because the server isn’t running.', act: ['Try again', 'again'] }
    case 'full': return { state, who: name, says: many ? 'have to wait, because the server is full.' : 'has to wait, because the server is full.', act: ['Try again', 'again'] }
    case 'failed': return { state, who: name, says: 'couldn’t be set up.', act: ['Change the setup', 'new'] }
    case 'lost': return {
      state, who: name, act: ['Start over', 'again'],
      says: now.crashed
        ? `stopped because of a problem on the server, but you can still look back at ${it}.`
        : `lost the connection, but you can still look back at ${it}.`,
    }
    case 'left': return { state, who: name, says: `stopped when you left the page, but you can still look back at ${it}.`, act: ['Start over', 'again'] }
    case 'gone': return { state, who: 'That town', says: 'is gone. A town lasts as long as its page stays open.', act: ['Start a new town', 'new'] }
    case 'reloaded': return { state, who: name, says: 'ended when the page was reloaded.', act: ['Start over', 'again'] }
    case 'finished': {
      if (now.canAddYear || now.addingYear) {
        const years = Math.round(weeks / 52)
        return { state, who: name, says: `reached the end of year ${years}.`, act: ['Add a year', 'year'], busy: now.addingYear }
      }
      return { state, who: name, says: isYearEnd(week, weeks) ? 'can’t run any longer than this.' : `stopped in week ${week}.`, act: ['Start a new town', 'new'] }
    }
    default: return null
  }
}
