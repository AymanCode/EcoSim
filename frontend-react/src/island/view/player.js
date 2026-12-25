// What the drawing tells the app about the player, and what it may ask for. IslandApp fills it in; without it only recorded towns are here.
export const player = {
  mine: () => [], // ids of the player's towns of this visit, the running ones first
  seen: () => 0, // the week the player's running town was left at
  fresh: () => false, // (id) true once, for a town that has only just been made
  ready: false, // a town can be started from here
  setup() {}, // open the start screen
  canRule: () => false, // (id) the player may change this town's rules now
  rules: null, // (host, town) puts the rules of a running town inside an element; returns how to take them out
  at() {}, // (id or null) the player's town on screen
  week() {}, // (t) the week on screen
  dock() {}, // (px) how high the dock is
}
const NOTHING = { ...player }
export const resetPlayer = () => Object.assign(player, NOTHING)
