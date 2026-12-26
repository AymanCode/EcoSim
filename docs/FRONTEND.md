# Frontend

The frontend is a React 19 and Vite package in `frontend-react/`. It holds three apps that share one entry point:

| App | Status | Opens at | Source |
|---|---|---|---|
| Town Run screen | Current | `/?view=next` | `src/next/` |
| Island view | Homepage | `/` or `/?view=island`, add `mode=2d` for the street map | `src/island/` |
| Classic dashboard | Legacy, frozen | `/?view=classic` | `src/App.jsx`, `src/screens/`, `src/shell/`, `src/ui/`, `src/charts/`, `src/index.css` |

[`src/main.jsx`](../frontend-react/src/main.jsx) asks [`src/next/pickView.js`](../frontend-react/src/next/pickView.js) which app to open and loads only that app's code, styles and fonts. The [island view](#island-view) opens by default. Most of this page describes the town Run screen.

## Running Locally

Use Node 22.22.2 or newer within the 22.x line. Start the backend, then Vite:

```bash
python -m uvicorn backend.server:app --reload --port 8002
cd frontend-react
npm ci
npm run dev
```

Open `http://localhost:5173/?view=next` for the Run screen or `http://localhost:5173/?view=island` for the island view. Vite proxies `/ws` and `/health` to the backend on port `8002`. The Docker image serves the production build through Nginx and proxies the same paths.

`/?view=next&demo` plays two recorded towns from `public/demo/` without a backend. The commands that record them are in the [frontend README](../frontend-react/README.md#demo-recordings).

## Screens

| Screen | Purpose |
|---|---|
| Set up | Choose the kind of experiment, a question or custom rules for each town, households per town, run length and town number (seed) |
| Run | Live towns side by side: a headline comparison, a drawn town per arm, key figures, household and business cards, a story chart, and recent events, all on one shared week clock |
| Town hall | A drawer that changes one town's rules during the run; changes take effect from that town's next week |
| All the numbers | A sheet over the Run screen with the short answer, output and wellbeing, and every compared figure with its history |
| End | The verdict at the horizon, with options to add a year or set up another question |

Set up offers three kinds of experiment:

- **Compare policies.** Two to four towns share the same households, seed, horizon and payment sequence, and only their rules differ. Each town gets an equal share of 10,000 households.
- **Free play.** One town with every rule available.
- **Test an AI mayor.** Shown, but disabled until a model is connected.

## Data Flow

```
Set up ──plan──▶ live/plan.js ──SETUP configs──▶ live/experiment.js ──one WebSocket per town──▶ backend
                                                        │
                                       frame-2 messages ▼
                                  data/session.js (one "arm" per town)
                                                        │
                       data/derive.js, narration.js, numbers/compare.js, town/model.js
                                                        │
                                                        ▼
                                          RunScreen, NumbersSheet, TownCard
```

- **Plan to configs.** [`live/plan.js`](../frontend-react/src/next/live/plan.js) turns the Set up plan into one `SETUP` config per town. Every town sends `payment_sequence: "income_first"` and `frame_profile: "lean"`, with the town's 17 policy levers as its initial policy.
- **Live experiment.** [`live/experiment.js`](../frontend-react/src/next/live/experiment.js) opens one WebSocket per town and sends `SETUP`, `START`, `STOP`, `CONFIG`, `TRACK`, `EXTEND` and `FINISH`. It holds faster towns so all towns advance together, and publishes one plain state object (`phase`, `arms`, `liveTick`, `towns`, `error`). [`live/useExperiment.js`](../frontend-react/src/next/live/useExperiment.js) throttles that state into React and opens sockets only from a user action. The message contract is in [WEBSOCKET_PROTOCOL.md](WEBSOCKET_PROTOCOL.md).
- **Arms.** [`data/session.js`](../frontend-react/src/next/data/session.js) copies what the screens read out of each frame into an append-only arm: every curated figure as a series aligned to ticks, the open firms, the tracked households, recent closures, events and policy changes. Raw frames are not kept. Recorded demo sessions go through the same path.
- **Clock.** [`live/useLiveClock.js`](../frontend-react/src/next/live/useLiveClock.js) follows the lowest week every town has reached until the viewer scrubs back; the recorded demo uses [`useReplay.js`](../frontend-react/src/next/useReplay.js).
- **Reading.** [`data/derive.js`](../frontend-react/src/next/data/derive.js) aligns towns by tick and reads values as of a week. [`narration.js`](../frontend-react/src/next/narration.js) turns numbers and events into sentences. [`numbers/compare.js`](../frontend-react/src/next/numbers/compare.js) resolves the compared metrics for the numbers sheet.
- **Rule checks.** [`policyRules.js`](../frontend-react/src/next/policyRules.js) ports the backend's lever group rules, so Set up and the Town hall stop a combination the server would refuse.

## Source Layout

| Path | Owns |
|---|---|
| `NextApp.jsx`, `pickScreen.js` | App shell; opens Set up, or the recorded demo when the query has `demo` |
| `setup/` | Set up screen and its state (`useSetup.js`) |
| `RunScreen.jsx`, `components/` | Run screen: horizon bar, story chart, stat cards, business list, household cards, feed, Town hall, end and lost-connection panels |
| `numbers/` | All the numbers sheet: answer card, number rows with history, wealth ladder, hires and layoffs, openings and closures, loans written off, rules in force |
| `town/` | Town drawings (see below) |
| `live/` | WebSocket experiment, React hooks, endpoint and session ids |
| `data/` | Arm building and read-side helpers |
| `catalog.js` | All user-facing wording and metric definitions |
| `narration.js`, `names.js` | Sentences from numbers and events; stable household names |
| `next.css`, `numbers/*.css`, `town/town.css` | Styles, scoped under `.nx` |

All copy lives in `catalog.js` or `narration.js`, so wording changes do not touch components.

## Town Drawings

`src/next/town/` draws each town as an isometric island (`Diorama.jsx`) or a Main Street side view (`MainStreet.jsx`). These are the Run screen's own drawings, separate from the 3D [island view](#island-view). They have three layers:

- **Model.** Pure modules (`model.js` with `townAt(arm, tick)`, `geometry.js`, `houses.js`, `lots.js`, `mood.js`, `cards.js`) turn one town's recorded weeks into everything a drawing needs for the week on the clock, without touching the DOM.
- **Scenes.** React components draw that model as three stacked SVGs sharing one viewBox: `back` (sky, sun, clouds), `world` (ground, buildings, signs, pins, with no CSS animation) and `motion` (weather, coins, pings, floating signs).
- **Motion.** One `requestAnimationFrame` loop per scene (`useSceneMotion.js`) writes attributes on refs, never sets React state per frame, and sleeps while the run is paused.

The split keeps Chromium's compositor layers low: two towns render with 13 layers and hold 60 fps. More detail is in the [frontend README](../frontend-react/README.md#the-run-screens-towns).

## Island View

The island view draws a town as a small 3D island. A shop's land is its share of sales, everyone in the town walks on it, and anything can be tapped to look inside. It plays two kinds of town:

- **Recorded towns** ship as files in `public/island/` and need no backend. Leaders who change a town's rules are recorded for now: you can see what they decided and why, but a live town has no leader.
- **Live towns** come from the backend while they run. Choose 3 to 10,000 households for one town or up to 5,000 each for two towns, for 1, 2, 5 or 10 years. Both towns use the same seed, size and duration. You can edit each town's starting rules separately.

The [exploration bar](../frontend-react/src/island/view/explore.js) offers the same actions on both maps.
It reads the displayed week and opens the existing cards. **Town trends** opens the six town charts.

You can change a live town's rules while it runs. The server works at most 8 weeks ahead of the screen, so a change lands within those few weeks. It then joins the town's list of decisions, in the same place as a leader's.

Both kinds become the same town object, so the drawing code does not need to know which it has.

The switch beside Classic changes the drawing without remounting `IslandApp`. It keeps the current town,
the week, playback and the live session. The [street map](ISLAND.md#the-2d-street-map) at `/?mode=2d`
works without WebGL. Its work count opens the town charts, and Follow opens a commuter's route.
The maps illustrate different things. The island shows everyone, while the street map draws a sample
of homes and trips and uses the whole town for the numbers.

| Path | Owns |
|---|---|
| `src/island/codes.js` | Shared codes and week arithmetic |
| `src/island/view/` | The drawing, the panels and the address |
| `src/island/rush/` | The Canvas 2D street map and illustrated commutes |
| `src/island/land/` | Island outlines and the land plan |
| `src/island/live/` | Turns server messages into a town and runs the simulation just ahead of the screen |
| `src/island/setup/` | Starting a town and changing its rules |
| `src/island/play/` | The run from start to finish, and what it says when it ends or something goes wrong |
| `public/island/` | Recorded towns |
| `scripts/island/`, `e2e/island/` | [Checks](../frontend-react/README.md#island-checks) |

The town object, the `PEOPLE` message and the land plan are described in [ISLAND.md](ISLAND.md).

## Checks

```bash
cd frontend-react
npm run lint
npm run test       # Vitest unit and component tests (jsdom)
npm run build
npm run test:e2e   # Playwright in Chromium
```

The Run screen's Playwright specs sit directly in `e2e/` and cover what jsdom cannot measure: no layout shift while stepping through every week at ten widths, place cards, town drawing layers, fonts, and a live review run. See the [frontend README](../frontend-react/README.md#browser-checks). The island view's specs are in `e2e/island/`, and its scripts are under [Island checks](../frontend-react/README.md#island-checks).

## Classic Dashboard

The classic dashboard ([`src/App.jsx`](../frontend-react/src/App.jsx)) is a seven-view research console (Config, Command, Population, Markets, Finance, Government, Logs) built with Recharts, Tailwind and the token stylesheet in `src/theme/tokens.css`. It asks for the full `frame_profile: "legacy"` frame. It is kept working but frozen: no new features, panels or rows.
