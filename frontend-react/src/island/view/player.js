// What the drawing tells the app about the player, and what it may ask for. IslandApp fills it in; without it only recorded towns are here.
export const player = {
  mine: () => [], // ids of the towns being run, or of the last ones that were
  ready: false, // a town can be started from here
  setup() {}, // open the start screen
  at() {}, // (id or null) the player's town on screen
  week() {}, // (t) the week on screen
  dock() {}, // (px) how high the dock is
}
const NOTHING = { ...player }
export const resetPlayer = () => Object.assign(player, NOTHING)
