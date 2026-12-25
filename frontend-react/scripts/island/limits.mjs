// What each check may measure before it counts as worse. `was` is what the prototype measured when the limit was set.
// All of these are provisional until one full run on a quiet PC. Measured here so far, on Halden only: walls, doors, trips
// and speed. The five-town wall number is from an earlier run on another PC, and `taps` and `same` have no clean run yet.
export const TOWNS = ['halden', 'verity', 'quill', 'brack', 'salt']

export const LIMITS = {
  walls: {
    solid: { most: 4, was: 2.4 }, // people inside something solid at any moment, all five towns together
    solidOne: { most: 2, was: 0.29 }, // the same for a single town
    vanish: { most: 0, was: 0 }, // people gone in the middle of a walk
  },
  doors: {
    blocked: { most: 0, was: 0 }, // doors with something in front of them
    cutOff: { most: 0, was: 0 }, // doors nobody can walk to
    gaveUp: { most: 0.05, was: 0.032 }, // share of trips that end somewhere else
  },
  taps: { wrong: { most: 0, was: null } },
  same: { differs: { most: 0.002, was: null } }, // share of a picture that changed
  // measured while the PC was busy with other work
  speed: {
    usual: { least: 45, was: 72.4 }, // frames a second
    big: { least: 18, was: 22.5 }, // the same with 10,000 people
    first: { most: 3000, was: 1494 }, // milliseconds until the island is on screen
  },
}
