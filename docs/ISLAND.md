# The island view

The island view draws a town as a small 3D island. A shop's land is its share of sales, everyone in the town
walks on it, and anything can be tapped to look inside. Both `/` and `/?view=island` open Places. The
percentage under each name is the largest shop's share of sales in its own trade for that week.
Places and Compare show the starting rules of recorded towns. A town you run shows its starting
rules until you make a change, then its latest change in effect at the week on screen. If two
towns show the same rounded value, the headline names the measure they have in common.

On either map, use the arrows in Places to pick a town by name and see its typical weekly pay.
The middle button enters that town. Inside, the arrows lead to a resident, a shop if one is open,
town hall and pay. Each button shows a result from the selected week or the latest reading by then.
Use the left and right arrow keys with the bar in focus. Escape closes the card and returns focus.
**Town trends** opens Jobs, Pay, Food, Rent, Savings and Mood for this town. **Explore pay** opens
the Pay chart directly. Both show the same four-week average for the week you chose.

Choose **Business** in 3D to light up open shops and market stalls. The arrows below the map
name a business and show its sales. Choose **Visit** to move closer. On either map, use **Previous**
and **Next** on a business or resident card to move between them without changing the week.
The arrow keys also work when those buttons or Close have focus. Back returns to the card you
came from. Close takes you back to the map.

**Business** starts with the leading shop when one is available. **Meet** remembers the last
resident you opened in this town on this map. Select their employer to visit it, then choose
**Back** to return to the same person. For someone without a job, the jobless pay line shows
the local rule. The town may pay less when money runs short.

A town you run opens at every week from week 1, on the week slider and on every graph. The weeks it
spends setting up are marked on the slider, and the week says so: "Year 1, week 5 · setting up". The mark comes
from the server's `setupWeeks`. Without it there is no mark. The town hall shows a dash for what went out in week 1,
because nobody knows what it held before.

A recorded town starts in week 13. In weeks 1 to 10 its town was setting up: from week 2 to week 10 every person in the
nine files works for a co-op, so the recording would say that nobody wants a job. The slider hatches the first 12 weeks and
gives the reason, also in its spoken description. Beside a recording, your own town starts in week 13 too.

When one business loses staff equal to at least 5% of the town's households between two readings, that
leads the town: "72 → 0 staff at Town Food Co-op, weeks 16 to 20". The sentence that is there in other
weeks stays under it in 3D. On the street map the loss is a button beside the people who want a job, on
screens at least 900 pixels wide. Select it to open that business's Staff chart at the same week, and close
the chart to return to it. The newest loss on screen counts, for eight weeks, and later weeks are never read
(`headlineLoss` in `view/staffing.js`). News keeps its own limit of 1%. If the town says how long setup was
(`town.setupWeeks`), the loss in the reading that spans the end of setup says that setup is over, and a loss
inside setup stays in News. The other views, Compare, Leaders and a town shown at another size do not lead with a loss.

While a public Food or Services provider is open and no private shop is, the island says that the town
co-ops make every sale. "No shops yet" means that nothing is open.

**New town** shows the starting rules, household count, duration and seed. Choose **Custom policy**
to edit the rules directly. The slider goes from 0 to 10,000 households in steps of one. You can also
type the exact number. Starting a town takes at least 3 households.

The island behind **New town** is the town as it opens: the public food and services co-ops, the clinic, the
town hall, homes and open land, with no private shops. The housing co-op is shown by the homes. The pictures in `src/island/setup/art/`
come from the app's own 3D view. `node scripts/island/setup-art.mjs` (from `frontend-react/`) makes them again.
For 100, 250 and 1,000 households it replays the simulator's week 1 readings for one seed. For 2,500, 5,000
and 10,000 the reading is constructed from the 1,000 town with the same opening rules. The count only picks the
nearest picture; moving the slider never starts a run.

**Compare** adds a second town with the same count, duration and seed. Choose **Edit policy** under
either island to change its rules. The two towns share the 10,000-household limit. If the first town
is larger than 5,000, setup shows the reduction to 5,000 each. Removing a town restores the original
count unless you edited it. Only starting the run asks the server to simulate the towns.

In Compare, open a resident in 3D or choose **Meet a resident** on the street map. The card
shows the other town's reading for the same household when both towns started together
and both have that reading. The date belongs to the household observation, which can be
earlier than the week on the slider.

The Run screen remains at `/?view=next` and its recording at `/?view=next&demo`. **Classic** opens
`/?view=classic` in a new tab if you have a town of your own. **Islands** in Classic always opens a new tab,
so the original session stays open.

It plays two kinds of town: recorded ones, which ship as files, and live ones, which come from the server while
they run. Both are the same object, so nothing that draws needs to know which it has.

## Loading the islands

The 3D view prepares one town per frame and lifts the loading screen after drawing the first complete
scene. While **New town** covers Places, the clock keeps stepping and the server can deliver readings.
The first week for each town starts the route change. Setup stays in front until the map has drawn
every town in the new view in the same frame. If drawing fails, setup gets out of the way of the recovery controls.

For a machine running WebGL in software, open `/?mode=2d` to skip 3D startup altogether.

## The 2D street map

Choose **2D** beside the navigation, or open `/?mode=2d` or `/?view=island&mode=2d` directly.
For example, `/?view=island&mode=2d#halden` opens Halden. Switching between **3D** and **2D** replaces
the drawing in place. It keeps the town or pair, week, playback state and live connection. A reload still
ends a live run. If 3D is slow to load or unavailable, choose **Open the island in 2D**.
The map uses Canvas 2D and never starts WebGL.

Select the work count to see Jobs, Pay, Food, Rent, Savings and Mood for the whole town. Drag the chart
or use the arrow keys to change the week. Closing the chart leaves the town paused at that week.

Choose a house or a traveller, or use **Follow a commuter**. Opening a card holds the weekly clock. The trip
can keep playing at that week, with its own pause button. Close the card to go back to the whole town.
Addresses, traffic, travel times and the day are illustrations. A commute connects a housed resident to their
employer at the displayed reading. Only that route is highlighted. Reduced motion shows the route still.

The map in `src/island/rush/` samples up to 64 households and has up to 42 business sites, depending on
street space. The counts use the whole town. Food and Services shops grow with their share of sales in their
own trade. Both maps use green for well, yellow for poorly but able to work and red for too ill to work.
On the 3D Mood view and the street map, a blue downward mark means a resident's mood is below
40. Select a mark to visit that resident. In 3D the camera checks the view of their head and
torso against nearby buildings and keeps its angle as long as it can see them.
Lower mood brings cooler colors and snow, using the island's four-week
average. The street drawing is cached between weather changes. The camera skips buildings beyond the
visible area, leaving room for shadows and lights. Moving scenes target 20 frames per second
and stop drawing while hidden, covered by setup or at rest.

## Where things live

| Folder | What it holds |
|---|---|
| `src/island/codes.js` | Shared codes and week arithmetic |
| `src/island/view/` | The drawing, the panels and the address (`#places`, `#halden`, ...) |
| `src/island/land/` | Island outlines and the land plan |
| `src/island/live/` | Turns server messages into a town, and runs the simulation just ahead of the screen |
| `src/island/setup/` | Start a town, change its rules |
| `src/island/play/` | The run from start to finish, and what it says when it ends or something goes wrong |
| `public/island/` | Recorded towns |
| `e2e/island/`, `scripts/island/` | Checks |

## A town

Week index `t` starts at 0, so `t = tick - 1`. People and shops are read every fourth week: reading `k = 0` is tick 1,
reading `k` is tick `4k`. `steps` is `floor(horizon / 4) + 1`.

```
town = {
  id, name, rule,            // rule: a few words on what makes it different
  n, seed, horizon, steps,
  recorded,                  // true for the files that ship with the app
  live,                      // newest week index with both totals and people. Nothing may read past it
  k,                         // newest filled reading
  setupWeeks,                // how many weeks it spends setting up. null when the server did not say, 10 in the recordings
  done,                      // the run reached its horizon or was finished
  pol,                       // rules in force now
  pt: [[tick, rules]],       // rules in force from each tick on
  w: { key: [] },            // one number per week, see below
  g: { inc, sup, hired, laid, out, no, seen, bad, debt, moved, wagesPaid, crewCash, crewStaff },   // town hall and hardship, one number per week
  firms: [{ id, n, k, b, from_, st, cash, rv, pr, pf, z }],
  ev: [[tick, 'open' | 'close' | 'rule', name or text, staff]],
  loan: [[tick, firmId, amount]], shock: [[tick, text, size]],
  ai: [{ t, s, why, ok, ch: [[lever, before, after]], short, mine }],
  hh: [person], folk, sites,
  flows,                     // where everyone's money came from, live towns only, see below
}
```

A live town keeps the same arrays and pushes onto them. Arrays for people are made once, at full length for the
horizon, so positions never move while a run goes on. Adding weeks to a run gives it a larger `steps` and new, longer
arrays with everything copied over, so read `town.steps` and `town.folk` each time and never keep them.

`firms`: `n` name, `k` sector (`Food`, `Housing`, `Services`, `Healthcare`, `PublicWorks`), `b` 1 for the town's own
co-ops, `from_` the first reading it appears in. The other arrays start at `from_`: staff, cash, sales that week,
price, profit that week. `z` is one letter per reading: `g` growing, `y` steady, `s` struggling, `x` not there.
A firm is only ever added at the end of the list, because people point at it by position.

`folk`: typed arrays of `n * steps`, person `i` at reading `k` is `i * steps + k`.

| Array | Type | Value |
|---|---|---|
| `J` | Uint16 | Position of the employer in `firms`, or a code from `codes.js` |
| `E`, `M` | Uint8 | Health and mood, 0 to 100 |
| `C` | Uint32 | Savings in dollars, cash plus bank |
| `W` | Uint16 | Weekly pay, 0 without a job |
| `O` | Uint16 | Rent owed. Live readings hold whole dollars rounded up. Recordings use units of two dollars |
| `X` | Uint8 | Home bits from `codes.js` |
| `R` | Uint16 | Weekly rent in whole dollars at each live reading |
| `ids`, `ages` | arrays of `n` | Household number, age |
| `rent` | array of `n` | Recorded towns' fixed weekly rent per household |

`flows` is `{ by, dropped }`. `by` maps a reading to `{ from, to }` and one typed array for each kind of money in
`PEOPLE.flows`. A town keeps the newest 24 MB of them, which is 57 readings of 10,000 households, and `dropped` is the
newest reading it let go. They live in memory only.

A resident's card uses them to say why savings changed between two readings (`view/money.js`): the change, the weeks and
the largest source or cost, then every kind of money one tap away. The lines add up to the change. "Everything else"
appears only when they differ by more than rounding explains. The card uses the newest reading at or before the week on
screen and gives its weeks. It keeps apart what was never recorded, what was let go to save room, and weeks when nothing
came in or went out. Recorded towns show the change alone.

The home card uses the selected reading for live rent, including after a run is extended.
`stepF(t)` in `view/core.js` gives a week's place between the readings and `weekAt(k)` goes back: week 1 is reading 0, week 4 is
reading 1. `clock.first` is the first week that can be opened, 0 for towns you run and 12 with a recording on screen.
Live household values such as savings and mood interpolate from the week 1 reading to the week 4 reading, then between readings four weeks apart.

`w`, from the tick frame (`C` = `curated`, `P` = `metrics.payment`, `N` = households, money rounded to 0.1):

| Key | Reading |
|---|---|
| `pay` `mood` `food` `pf` `ph` `ps` `hall` | `C.typicalWeeklyPay` `C.happiness` `C.foodSpendPerHousehold` `C.priceFood` `C.priceHousing` `C.priceServices` `C.townHallCash` |
| `sales` `tax` `help` | `C.salesExceptRentThisWeek / N` `C.townHallIncome / N` `C.familySupportPaid / N` |
| `open` `weak` `nohome` | `C.firmsOpen` `C.firmsStruggling` `C.homelessHouseholds` |
| `wages` `wtax` | `P.income.ordinary_net / N` `P.income.ordinary_tax / N` |
| `rent` | `(P.rent.current_paid + P.rent.arrears_paid) / N` |
| `card` | `P.fiscal.food_credit.issued / N`, 0 without a program |
| `out` `work` `ill` | Per 100 people: looking for work (of those able to work), working, unable to work |
| `late` | People who owe at least a dollar of rent, the ones with `BEHIND_ON_RENT` set |
| `mid` `lo` `hi` `top` `bot` | Savings: middle, poorest tenth, richest tenth, share held by the richest tenth and the poorer half |

The last three rows come from the people readings. Weeks between two readings are drawn on a straight line.
`out` is the server's own `peopleOutOfWorkPer100` at a reading: a few people keep a job while they are marked unable to
work, and only the server can leave them out.

`g`: `C.townHallIncome`, `C.familySupportPaid`, `eventCounts.hired`, `eventCounts.laidOff`,
`P.rent.evictions_this_tick`, `P.care.funding_denials + eventCounts.careDenied`, `eventCounts.careCompleted`,
`eventCounts.loanDefaults`, `metrics.govDebt * 1e6`. The server sends the debt in millions; `debt` is in whole dollars
like the rest.

Four more come from `C.publicWorks`, the town hall's own crew: `moved` (what the hall put in that week), `wagesPaid`
(wages the crew paid that week), `crewCash` (what it still holds) and `crewStaff` (how many work there). A week without a
crew is 0 in all four. They are `null` when nobody recorded them: an older server, and wages without a payment book.
Recordings do not have them. A server that sends `setupWeeks` or `publicWorks` counts as one that records them.

## Everyone, from the server

`SETUP` takes `people_every`, a whole number of weeks. Left out or 0, nothing changes. With it on,
`SETUP_COMPLETE` gains `people: { every, ids, ages, setupWeeks }`, and after the tick frame of tick 1 and of every tick that
divides by `people_every` the server sends:

```
{ "type": "PEOPLE", "tick": 4, "count": 1000, "columns": { ... }, "flows": { "from": 2, "columns": { ... } } }
```

Each column is base64 of a little-endian array in the order of `ids`:

| Column | Type | Value |
|---|---|---|
| `work` | uint8 | 0 works, 1 looking for work, 2 unable to work, 3 gone |
| `firm` | uint32 | Employer id, 0 without one |
| `savings` | uint32 | Whole dollars, never below 0 |
| `pay`, `owes`, `rent` | uint16 | Whole dollars. `owes` is rounded up after taking off a cent |
| `mood`, `health` | uint8 | 0 to 100 |
| `home` | uint8 | 1 no secure home, 2 owns it and has no landlord, 4 owes at least a dollar of rent |

`flows` says where each household's money came from and went in the weeks `from` to `tick`. The columns are in
[WEBSOCKET_PROTOCOL.md](WEBSOCKET_PROTOCOL.md#everyone). An older server leaves it out, and so does a recording.
`setupWeeks` is how many weeks the town spends setting up, while every job is at one of its co-ops.

It never touches the economy or its random numbers: the same seed gives the same town with it on or off.

## The land plan

`createLandPlan({ banks, form, steps })` hands out the land one reading at a time and never looks ahead.

```
plan.extend(k, firms)   // firms as in town.firms; adds reading k
plan.sites              // { [firmId]: { x, y, w: [], ax: [], ay: [], a: [], slot, bank } }
```

`x, y` is the point the land grows from and `w` its weight in the power diagram (`Geo.cell`). `ax, ay` is where the
building stands and `a` is the share of the bank in thousandths. Food shops share the north bank and Services the
south. Land is the average share of sales over the readings around `k` that are already in, and an open shop
always keeps at least 1.3%. At most 32 shops of a kind hold land at once and at most 72 have a place in total.
Slots and spots of shops that closed are used again.

A town of 2,000 people or more keeps a strip of each bank free for the market (`landBanks` in `land/growing.js`), and shops
without land have a stall there (`view/market.js`). `view/land.js` draws only the shops that matter for the week on screen,
in `I.shops`; `I.by` has everyone who ever had land. A closed shop stays boarded up for four readings, then its place is cleared.
`town.work(ms)` finishes the land of a new reading a little at a time; `live` moves on when it is done.

## Live towns

```
const run = startRun(plan, { onChange })   // plan as in src/next/live/plan.js, plus name and rule for each town
run.towns                                  // live towns, growing
run.state                                  // 'connecting' | 'running' | 'paused' | 'done' | 'lost' | 'failed'
run.shown(t)                               // the week on screen; the server is held when it gets 8 weeks ahead
run.pause() run.resume() run.setRules(i, changes) run.extend(weeks) run.finish() run.close()
```

`setRules` lands within those few weeks. Its receipt becomes an entry in `ai` with `mine: true`, so the list of
decisions shows what the player did in the same place as what a leader did.

The server works up to 8 weeks ahead, so a year can be finished there while the screen is still in week 45. A finished
run takes no change of rules. From then on `session.current().over` holds, for each town, `'year'` when another year can
be added, `'last'` at the longest run (5,200 weeks) and null otherwise. The town hall then says that the change can start
next year and offers **Add a year and apply**. `session.addYearWith(i, changes)` keeps the choice as pending, sends one
`EXTEND`, and sends the `CONFIG` once every town of the run has the longer horizon. A year that is already being added
takes the choice along. Nothing is extended without a press, and the date shown is the one on the receipt.
A change still without an answer when the run ends is kept as `rules[i].later` and offered for the next year; if its
receipt comes after all, it has started and is no longer offered. If the run is lost first, the choice moves to `failed`.
A choice that was only picked is kept there too, through `session.keepLater(i, changes)`, from the moment the year is
worked out. It is there again after the panel was closed or the map was changed, until Undo or until it is sent. An
unsent choice from earlier in the year still ends with the panel.
At the end of a finished year the rules can still be changed for as long as a year can be added or is being added.

Diamonds on the week slider mark town hall decisions, including decisions to leave the rules
alone. Up and Down move one week, there and on the graphs. In Town Hall, the decision week shows one reading.
Once a later week is available, a changed rule compares the last reading before it took effect
with the week on screen or the next decision, whichever comes first. Live job counts use the
last actual household reading before the change and give its date. For example, a service
price cap puts service prices beside the decision. Jobs, mood and the hall balance stay visible.
A dash means there was no reading that week. Other changes can also affect these numbers.

Below the change that makes the town hall hire people, the card says what came of it (`hiringAt` in `view/hiring.js`): who
works there at the newest reading, what the hall moved to the crew, the wages paid and the cash the crew still has. Each
has its own weeks, and an amount that was not recorded is left out. Only the weeks from the decision to the one on screen
are read, up to the week before the rule is switched the other way. The person or the crew's staff chart is one tap away,
and Back returns to the same decision. The rule's row under Rules now gives the headcount and leads to the same place.
Recorded towns show the people alone.

The hall's weekly spending covers the last eight weeks: income less the change in what the hall holds. A transfer to the
crew inside those weeks is added back and shown on a line of its own with its date, because it was paid once. The chart
keeps the full drop.

`run.kind` says what went wrong: `full`, `unreachable`, `setup`, `dropped`, `lost`, `crashed` or `unreadable`. A run that
ends on a week that does not divide by 4 stays at its last full reading. A leader's decision comes without a short
version, so `short` is the first sentence of its reason.
