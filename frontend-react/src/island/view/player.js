// What the drawing tells the app about the player, and what it may ask for. IslandApp fills it in; without it only recorded towns are here.
export const player = {
  mine: () => [], // ids of the player's towns of this visit, the running ones first
  fresh: () => false, // (id) true once, for a town that has only just been made
  ready: false, // a town can be started from here
  onDraw: null, // while starting a town, ask which towns were drawn in this frame
  setup() {}, // open the start screen
  at() {}, // (id or null) the player's town on screen
  atEnd() {}, // (id or null) a single live town showing its last week
  dock() {}, // (px) how high the dock is
}
const NOTHING = { ...player }
export const resetPlayer = () => Object.assign(player, NOTHING)
