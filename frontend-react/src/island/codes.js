// What a person is doing in one reading. Below NOT_WORKING it is the position of
// their employer in town.firms; from there up it says why they have no employer.
export const NOT_WORKING = 65000
export const LOOKING = 65535
export const UNABLE = 65534
export const GONE = 65533

export const worksAt = code => (code < NOT_WORKING ? code : -1)

// Bits of a person's home reading.
export const NO_HOME = 1
export const OWNS_HOME = 2
export const BEHIND_ON_RENT = 4

// People and shops are read at week 1 and then every fourth week. Totals are read every week.
export const PEOPLE_EVERY = 4
export const stepsFor = weeks => Math.floor(weeks / PEOPLE_EVERY) + 1
// t is a week index that starts at 0, so t = tick - 1.
export const stepOf = (t, steps) => (t < 3 ? 0 : Math.min(steps - 1, Math.floor((t + 1) / PEOPLE_EVERY)))
export const tickOfStep = k => (k === 0 ? 1 : k * PEOPLE_EVERY)
