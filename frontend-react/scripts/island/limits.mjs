// What each check may measure before it counts as worse.
// `was` is the worst the prototype measured in normal runs on one PC, in December 2026: walls and doors two runs over
// all five towns, taps two runs on the wide screen and five on the phone, speed ten runs and twelve more at the usual size. The prototype is gone, so
// these numbers are what is left of it. The room between `was` and the limit is only what differs from run to run.
// A PC that is busy with other work slows the picture down and makes walls and speed look worse: run those again when it is quiet.
export const TOWNS = ['halden', 'verity', 'quill', 'brack', 'salt']

export const LIMITS = {
  walls: {
    solid: { most: 2, was: 1.4 }, // people inside something solid at any moment, all five towns together
    solidOne: { most: 0.8, was: 0.42 }, // the same for a single town
    vanish: { most: 0, was: 0 }, // people gone in the middle of a walk
  },
  doors: {
    blocked: { most: 0, was: 0 }, // doors with something in front of them
    // doors nobody can walk to in at least one of the six weeks looked at. The same ones every run, and the same in the prototype.
    cutOff: { quill: 7, brack: 1, salt: 82 },
    gaveUp: { most: 0.03, was: 0.018 }, // share of trips that end somewhere else
  },
  taps: {
    wrong: { most: 0, was: 0 }, // a tap that opens the wrong thing
    past: { most: 2, was: 2 }, // taps on a small person that open the shop beside them, for one screen size
  },
  same: { differs: { most: 0.0002, was: 0 } }, // share of a picture that changed
  speed: {
    usual: { least: 50, was: 51.1 }, // frames a second, about 60 on a quiet PC
    big: { least: 22, was: 23.4 }, // the same with 10,000 people, 34 on average
    first: { most: 1600, was: 1306 }, // milliseconds until the island is on screen, the middle one of three
  },
}
