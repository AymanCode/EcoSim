# Simulation Guide

This document describes the current runtime behavior of EcoSim as implemented in the Python code.

## Overview

EcoSim is a tick-based agent-based model. One tick is approximately one simulated week, and the default year length is 52 ticks.

Active actors:

- Households: workers, consumers, patients, tenants, savers, borrowers, and firm owners.
- Firms: producers and employers in Food, Housing, Services, Healthcare, and internal/public-work paths.
- Government: tax collector, transfer provider, policy actor, baseline-firm owner, subsidy source, and fiscal-pressure tracker.
- Bank: optional credit and deposit channel. The standard large-economy setup creates a bank; the engine can still run without one.

The default dashboard setup creates households, four baseline safety-net firms, a queue of private firms, a government, and a bank. Baseline firms are active immediately. Private Food and Services firms are queued during warmup and activated afterward; Housing and Healthcare currently use a baseline-led provider model at startup.

## Runtime Stack

```text
frontend-react
  -> WebSocket /ws
backend/server.py
  -> SimulationManager
backend/economy.py
  -> Economy.step()
backend/agents.py
  -> HouseholdAgent, FirmAgent, BankAgent, GovernmentAgent
backend/config.py
  -> SimulationConfig defaults
backend/policy_schema.py
  -> runtime and LLM policy schema
```

## Initialization

The WebSocket `SETUP` command is validated by `SetupConfig` in [`backend/server.py`](../backend/server.py). Supported setup fields are:

- `num_households`: default `1000`, backend-valid range `3` to `100000`
- `num_firms`: default `5`, backend-valid range `1` to `1000`
- `seed`: optional integer seed
- `enable_llm_government`: optional boolean
- `disable_stabilizers`: boolean
- `disabled_agents`: any of `households`, `firms`, `government`, `all`

The large-economy factory lives in [`backend/tools/runners/run_large_simulation.py`](../backend/tools/runners/run_large_simulation.py). It creates:

- four baseline firms, one each for Food, Housing, Services, and Healthcare
- queued private firms, distributed primarily to Food and Services in the current startup model
- households with distributed skills, ages, and starting cash
- seeded initial doctors for the baseline Healthcare firm
- firm ownership links from firms back to households
- a bank with cash reserves scaled by household count
- a government with starting cash scaled by household count

## Tick Lifecycle

The authoritative lifecycle is `Economy.step()` in [`backend/economy.py`](../backend/economy.py). The default `legacy` sequence is:

1. Refresh warmup state, activate queued firms after warmup, reset per-tick telemetry, apply post-warmup stimulus if active, refresh subsidy caps, reset bank telemetry, apply random shocks, reset healthcare tick state, lock doctor health where configured, and enqueue healthcare requests.
2. Build market views and unemployment statistics.
3. If government stabilizers are enabled, update loan commitments, execute authorized bailouts, and maintain or deauthorize public-works capacity.
4. Firms refresh one shared health snapshot, consider long-term capital loans, plan production/labor, record working-capital diagnostics, plan prices, apply price/rent stabilization caps, plan wages, disable ordinary labor-market hiring for Healthcare, and plan capital investment.
5. Issue working-capital bridge credit where enabled and eligible.
6. Process firm investment loan requests through the bank.
7. Enforce the active minimum-wage floor in firm wage plans, then snapshot the posted offers. `Economy.get_posted_wage_offers()` returns that snapshot (private firms by default; `include_baseline=True` adds government baseline firms), and `FirmAgent.get_wage_offer_floor(benefit)` returns the floor each firm's offer rule applies: `max(minimum wage, 1.5x benefit)` for annual-review firms and private Food-type firms on the weekly rule, the minimum wage alone for baseline, healthcare and weekly-rule Services firms. Neither changes any offer.
8. Households update education status, job-search cooldowns tick, labor plans are created, and unemployment guardrails normalize search/reservation state.
9. If the bank exists, households may request consumption loans and the bank may originate them. On `income_first`, `CONFIG.households.count_bank_savings` (default on) makes the loan request, the money part of job desperation and the employed worker's money-stress job search read cash plus withdrawable deposits; with it off, and on the other payment sequences, they read cash alone. `CONFIG.households.everyday_banking` covers the remaining rules: see [Bank And Credit](#bank-and-credit).
10. Labor matching runs through the configured matcher, records hire/layoff events, and records failed-hiring regime events.
11. Firms and households apply labor outcomes; firm rosters are synchronized with household employment state.
12. Firms produce goods/services and update expected sales.
13. Household wages/CEO pay, progressive wage tax and benefits settle once. Existing capital-investment proceeds reach households. Households plan shopping from actual take-home receipts and current liquidity, then withdraw accessible deposits. On `income_first`, `CONFIG.households.personal_cushion` (default on) sets the size of that budget: see [Household Cushions](#household-cushions). Performance mode reuses seller choices while refreshing monetary budgets every week. Within the budget, the money for minimum food at the mean posted Food price goes to food before tastes split the rest; on `income_first`, tastes split the budget and `CONFIG.households.food_before_services` (default on) raises food to the minimum only for households the split would leave short; `income_late` splits by taste alone.
14. Food, Services, and tradable goods clear through the goods market.
15. Services firms may expand employee-slot infrastructure; bank-backed service infrastructure loans may be offered.
16. Housing rental market clears, repairs apply, housing firms consider unit expansion, and bank-backed housing expansion loans may be offered.
17. Miscellaneous revenue is redistributed through the internal misc firm path.
18. Healthcare firms process queued visits up to effective capacity; households pay with cash/deposits, subsidies, or medical loans where available. With `CONFIG.households.healthcare_food_first_reserve` (default on; off is main's behavior), a queued household's weekly consumption budget holds back the visit's expected out-of-pocket cost (`Economy.expected_healthcare_out_of_pocket_all()`) after minimum food: the claim order is rent and loan installments, minimum food (priced at the highest posted price among Food sellers with stock, or among all active Food firms when none have stock), the visit (capped at what is left), then the rest, on every payment sequence. The budget is the flag-off budget capped at liquidity less the reserve. Nothing is charged before service.
19. Government assesses firm profit and property taxes from sales (on `income_first`, the land tax takes the place of the property tax). Household tax and benefit totals retain the earlier assessment.
20. Firms receive sales revenue, pay taxes, and apply price/wage updates.
21. Bank loan repayments are collected after wages and sales are available.
22. Household purchases, remaining medical fallback payments and consumption receipts are applied; income already received is skipped.
23. Remaining firm fiscal results settle. Household wage taxes and benefits remain in weekly telemetry without a second cash transfer.
24. The treasury pays a week of interest on public debt to the bank. Bank deposit rates update, household deposit sweeps/withdrawals run, credit scores update, and settled loans are cleaned up. An owned bank then closes its week: guarantees, running costs, the new base rate and the owners' payout.
25. Government infrastructure, technology and social spending are applied and routed back into circulation where appropriate. The treasury then borrows any cash shortfall from the bank or repays debt from cash above its working balance. The misc bond buy runs only while no debt is owed.
26. Investment taxes are collected and fiscal pressure/spending efficiency are updated from the whole week's treasury flows (see [Treasury books](#government)). Flows from the exits in the next step are added to the same week.
27. Household wellbeing updates run, with lower cadence in performance mode.
28. Bankrupt private firms exit and eligible new firms enter under-served sectors.
29. If rule-based government stabilizers are enabled and the LLM government is disabled, automatic government policy adjustment runs.
30. Statistics, health diagnostics, firm-distress diagnostics, and sector-shortage diagnostics update.
31. Firm profits and healthcare worker bonuses are distributed to household owners/workers, household ledgers finalize, affordability telemetry updates, and the simulation clock advances.

The server applies pending runtime config changes and completed LLM decisions only at safe boundaries around this tick loop.

## Households

Households maintain cash, bank deposits, skills, age, employment state, wage, health, happiness, morale, expectations, preferences, inventory, medical status, debt, and history used by the live UI.

Key current mechanics:

- A household can work only if `health >= 0.10` and it is not in the student phase of medical training.
- Unemployed, work-capable households are normalized into active job search by default through `ECOSIM_FORCE_UNEMPLOYED_SEARCH=1`.
- Long-term unemployed reservation wages are clamped to an observable market anchor by default after `ECOSIM_UNEMPLOYED_CLAMP_TICKS=8`.
- Employed households can perform staggered on-the-job search after warmup. If a switching attempt fails to match, the household keeps its prior employer. On `income_first`, `CONFIG.households.know_your_worth` (default on) makes a worker who looks around, about once a year, judge each trade by what its average offer would pay them with their own skill and experience there. They move for a raise of their own `job_switch_threshold` (10% to 25%), or `trade_change_raise` (1.5) times that to change trade, and turn down a job that pays less than that, unless they were about to be laid off anyway. If the new employer cannot pay them, they go back to the old one when it can still afford them; otherwise they are out of work. With it off, and on the other sequences, a worker compares the basic offer in their own trade with their full pay, so almost nobody moves.
- On `income_first`, workers leave a business that does not pay them (`CONFIG.households.quit_when_unpaid`, default on). After warm-up, someone who has gone 2 to 6 weeks in a row without full pay (`unpaid_weeks_range`, by how patient they are) quits before the week's work, counts as out of work from that week, can claim help for people out of work at once, and looks for a job the next week. What they are owed stays owed until the business pays or closes; a closing business may not cover all of it. A new job starts a new count. If a new job falls through, only someone still willing to wait goes back. Nobody applies to a business that owes wages, including people changing jobs. Doctors and residents stay, because they can only work at a clinic. The event is recorded as a layoff with the reason `unpaid`.
- Matching wage premiums in the current matcher are `25% * skill_level` plus `3%` per year of category experience, capped at `30%`.
- Skill grows on the job once a year: `skill_growth_rate * (1 - skill)` per week worked, credited every 52 ticks. With `CONFIG.households.skills_dynamics` (default on) skill also wears off while out of work, at a fixed `skill_loss_per_year_out_of_work` (default 0.04 skill units per year, applied weekly, `skill = max(floor, skill - a / 52)`), and never below the household's week-1 skill (the floor); paid education raises the floor. `CONFIG.households.skills_weekly_learning` (default off, read only with `skills_dynamics` on) credits learning weekly instead of yearly. With `skills_dynamics` off, skill never falls (as before).
- People out of work with a skill below 0.5 can buy a lesson each week: `training_cost` ($100) for `training_skill_gain` (0.005) skill. On `income_first`, `CONFIG.households.train_when_worth_it` (default on) makes them buy one only when the extra pay it brings, on the pay they expect to earn, covers its price within the years they are willing to wait (`training_patience_years`, 2 for the least patient to 10 for the most), and only with savings above the cushion they want, counting money at the bank (over $300 within reach when there is no cushion to go by, such as before the first shop). At today's price a lesson adds about 5 cents a week, so nobody buys one; a cheaper or more useful lesson brings training back. With it off, and on the other sequences, anyone with over $300 in cash buys one. Doctors and medical training are outside this rule: doctors are the most skilled 2% of households, rounded up and at least one for each healthcare firm, named when a town starts.
- Default consumption planning uses actual take-home wage/benefit receipts, personality-driven saving behavior, current cash (including approved credit and released capital proceeds), and accessible deposit liquidity. Cash received after shopping, including end-of-week dividends, enters the following week's wallet. On `income_first` part of those dividends counts as pay there: see [Household Cushions](#household-cushions). Named payment experiments retain their specified sequences.
- Health, happiness, and morale update from food, housing, services, employment, wage satisfaction, healthcare, poverty stress, and government social multipliers.
- Medical training has student/resident/doctor stages. Residents and doctors add healthcare capacity; doctors are seeded during large-economy initialization.

## Firms

Firms plan before state mutations are applied. The common pattern is:

1. compute a shared health snapshot
2. plan production and labor
3. plan price
4. plan wage
5. apply labor, production, sales, taxes, price, and wage changes later in the tick

The shared firm-health snapshot includes cash runway, smoothed profit margin, sell-through rate, inventory weeks, unfilled-position streak, turnover, survival mode, burn mode, and a category wage anchor.

Private firm behavior includes:

- inventory-aware production and pricing
- sector-specific pricing paths for generic firms, housing, healthcare, baseline firms, and services
- wage planning that uses the active minimum-wage floor, unemployment, benefit levels, firm health, and hiring pressure
- survival and burn modes under distress
- staged layoffs and hiring gates
- capital investment, service infrastructure, housing unit expansion, and bank/government-backed lending paths
- bankruptcy when cash falls below the configured threshold or distress persists through the zero-cash guard; on the legacy payment sequence a firm can exit overdrawn, and that negative cash is paid before it is removed (a PublicWorks firm's by the treasury, a private firm's by its lenders, the bank only from cash above required reserves; `market.settle_legacy_exit_deficit`, default on)
- new firm entry into under-served sectors

Baseline firms are protected from bankruptcy and provide a safety-net floor. Public works can create additional baseline-style capacity when enabled by policy.

**v1.9 - Legacy exit-deficit accounting (#57 accounting split, 2026-10-22).** Before: removing an overdrawn firm on the legacy payment sequence discarded its negative balance and increased total money by that amount. After: with `market.settle_legacy_exit_deficit=True` (default), its lenders bear the deficit in proportion to their outstanding claims; with no lender the bank bears it, up to cash above required reserves, and the treasury pays the remainder. PublicWorks deficits go entirely to the treasury that capitalized those firms. The treasury share enters the same tick's spending, fiscal balance and budget pressure; contractual loan write-offs remain separate. `False` restores the prior accounting. Exit eligibility stays as on main: all registered baseline providers remain protected, while private Housing and Healthcare firms may exit. There is no recurring provider bailout or baseline retirement in this change. Gradual retirement is separate proposal work, not implemented here.

**Owners take spare cash home** (`CONFIG.firms.owners_take_spare_cash`, default on, `income_first` only). Every week owners share part of that week's profit. With the switch on they also take home some of the cash the business does not need, since money left in the till earns them nothing.

- The business keeps a cushion first: 8 weeks of its costs and loan payments for the boldest owner, 28 for the most cautious (`owner_cushion_weeks_range`, read from `risk_tolerance`), and never under $10,000 (`owner_cushion_min`). Costs include the manager's pay, and after a quiet week the costs it plans for fall by at most 5%, so one week without staff does not empty the till. This week's equipment and expansion are already paid by then, and what a research project still has to be paid stays in the business.
- Each owner has an equal share of what is above the cushion and takes 5% of it a week, or 10% while they have less saved than they want.
- Clinics, businesses that owe wages, businesses in survival mode and businesses without an owner pay nothing extra.

**Land tax** (`CONFIG.government.land_tax_all_businesses`, default on, `income_first` only). Every business but the clinic pays the government for the land it uses, each week. It replaces the landlord's property tax.

- A landlord has one space per home and a Services business one per worker place. A Food shop has a fixed 20 (`firms.food_shop_land_spaces`). A town of 1,000 or more households uses about 1.4 to 1.8 spaces per household in its first five years, and a town of 300 about 2.
- The rate is the government lever `land_tax`, in dollars per space a week: 0 to 5, starting at 0.04. That start raises about what the landlord's property tax raised.
- The tax comes off taxable profit. Businesses count it as a cost when they set prices and rents, and a landlord or Services business counts it before building more space. A bank counts it when it judges a loan. Public shops set warm-up prices from wages alone, so the tax does not reach those prices until warm-up ends.
- The player sets it under taxes, with the weekly bills shown beside the slider. The LLM government can move it by up to $0.50 a decision. The scripted government in `tools/llm/run_government_control_compare.py` raises it while the treasury is in the red and lowers it back afterwards.
- With the switch off, or on `income_late` and `legacy`, the lever cannot be set and landlords pay the earlier property tax.

**Owners choose their staff** (`CONFIG.firms.owners_choose_staff`, default on, `income_first` only). It covers private Food and Services shops. Public shops, landlords and clinics keep the earlier rules.

- **Hiring goes by value for the pay.** The owner compares what an applicant looks likely to add with their usual pay, using skill and years in the trade. In Food, skill is worth what it costs and trade experience is worth more. In Services, skill is worth more than it costs. Someone with a job who would turn the pay down is passed over, so the opening goes to the next person.
- **Owners misjudge strangers.** Each shop sees each applicant as up to 10% better or worse than they are (`applicant_misjudgement`) and does not change its mind from week to week.
- **A Food shop does not chase every week.** It keeps staff it does not need for 8 weeks (`replacement_cost_weeks`), about what replacing them would cost, then goes down to the most it needed in that time. It hires for a gap that has lasted 2 weeks (`short_staffed_weeks`), or at once after turning customers away or selling nearly everything it had. A shop cuts at once when its smoothed profit margin is negative, it has under 4 weeks of cash, or unsold stock has piled up for long enough to start a clear-out (burn mode). One large loss can be enough to turn the margin negative. Headcount promised to a lender is kept but not remembered as staff the shop needed. A healthy shop with nobody spare may still take one person a week who comes asking from another job. Any other shop that planned no hires takes on nobody.
- **The weakest fit goes first**, by the same comparison without the misjudgement. Each year at the shop counts 5% in a person's favor, up to 25%. The same order applies when a shop cannot fund its payroll.
- These are the owner's beliefs. What people actually produce is the next rule.

**Better staff can make more food** (`CONFIG.firms.food_staff_raise_capacity`, default on, `income_first` only). Skill, experience, wellbeing and government infrastructure raise what a Food shop's staff can make. The shop uses last week's figure for its own staff when it decides on output, hiring, prices and equipment, and staff still make only what it planned. Output is measured against usual staff (`food_staff_usual_output`, 1.67 times a basic worker), so a shop with usual staff makes what the same number of basic workers would. With it off, and on the other sequences, output is capped at what basic workers could make, so skill and infrastructure add nothing in a shop at its headcount limit.

**Owners have a character** (`income_first` only; `backend/owner_character.py`). Every private Food and Services shop is run by a person. They draw four traits from 0 to 1, each on its own: ambition, caution, patience and care for staff. How productive a Food shop's staff are is drawn apart from all four. This replaces the aggressive, moderate and conservative labels for those shops.

- **A profit goal.** The most ambitious owner is happy with 4% of sales after every cost, the most contented wants 14% (`owner_profit_goal_range`). US restaurants keep about 9% and grocers less. Above the goal, a Food owner cuts prices while there is food left to sell and cash to spare. When the shop sells out, they take on staff if one more person would earn their pay and there is money for it, and charge more if not. Well under it, they try a higher price. A Services owner builds the goal into the price, or one more wage for themselves in a shop too small for the goal to pay one. The shop's own costs set its lowest price.
- **Holding a price.** A Food owner thinks about the price every week and changes it only now and then. Sales, profit and costs move the price they have in mind as above. The price on the shelf follows once it has stood for 13 weeks and the two are at least 8% apart, by 15% at most. Mixed weeks move the price in mind up and back, so only a clear shift brings a new price. A cut to clear a pile of unsold food waits 4 weeks. The owner does not wait when a sale costs more than it brings in, when a rise drove customers away, or when the shop is running out of money. A new shop tries prices freely for its first 26 weeks.
- **Ambition** also hires faster, adds more space at a time, and leaves money in the shop while saving for it. **Caution** keeps a bigger cushion and waits longer to hire. **Patience** moves prices slowly, looks back further and gives beginners a chance. **Care** keeps staff longer, lets fewer go at once and gives bigger raises in good years.
- **Saving up for space.** A full Services shop can buy ten places for $5,000 or one or two for $7,000. An owner who sees that ten are worth it but cannot pay yet saves for them and does not buy the dearer upgrade.
- **Short of cash but busy.** A shop that turned customers away, is not losing money, and earns more from its last worker than they cost keeps everyone, even with under four weeks of cash. It stops paying for quality until it has about four weeks of pay again.
- **Losing money.** An owner pays for quality only while there is some left to gain, and a Services price then no longer includes it. A Services shop that has been losing money and sells less than 90% of what it could lets one person a week go.

**Owners learn about people** (`income_first` only; `backend/owner_lessons.py`). First impressions get sharper with every hire: half as far off after 20, and at best a quarter of the usual error. A Food owner compares what the staff made with what the same people would have made with no years in the trade, and trusts experience less when it adds nothing. They always keep at least half their trust in it.

**Owners learn about their trade** (`income_first` only; `backend/owner_trade_lessons.py`).

- **Near misses.** A week in survival mode or without cash makes an owner more careful. It wears off over about a year.
- **Price rises that backfire.** The owner checks a rise of 2% or more after 4 to 8 weeks of sales. If it lost customers and more than 3% of weekly takings, they go back to the old price and do not raise it for 13 weeks. They do not blame the price when the shop sold out anyway or when the other shops emptied as much.
- **Rivals.** Every 13 to 26 weeks the owner looks at the other shops' prices, quality and staff. If their own sales fell while a cheaper shop of similar quality grew, they settle for one point less profit, up to five points below where they started. The goal recovers when sales do.

**The public grocer steps back** (`income_first` only; `backend/starter_shops.py`). After warm-up it keeps staff for the orders it gets. Once private grocers sell half the town's food over 8 weeks, it shrinks to one person per 200 households, at least two. It grows back when they sell less than 40% or none is left. From its first look at the trade on, the treasury pays the part of its wages that its own cash cannot (`gov_public_grocer_pay_this_tick`), and promises nothing when it is empty. It offers the minimum wage. When nobody takes its open places, it offers what the middle private shop does until they are filled. The other public shops keep the earlier rules.

**People open and close shops for a reason** (`income_first` only; `backend/founders.py`).

- **Who and what.** One person with money to spare thinks about it each week, more likely someone with years in Food or Services. They pick the trade they know, or the one where more shops have a queue at the door.
- **Why.** They work out what a shop like the usual one would leave them, with a personal guess at sales from 40% too low to 40% too high. A new Services shop has five places for staff, so there they judge a shop of that size. They open it if that beats their wage or benefit.
- **Money.** Next to a bank loan the founder puts in 10%. Without one they pay it all. Every shop has an owner.
- **Running it.** The founder is the manager and takes no more pay than the shop made last week. In a bad week the shop still pays for their food and rent (`founders.living_pay`): enough to cover both after tax, from what the till holds once the staff are paid. That is only for someone without another job whose savings would drop below what they want. They leave the profit in the shop when the cash behind it is still owed to the bank. While saving for ten more places they live on one to two ordinary wages, less when they are ambitious, and never on less than food and rent.
- **Growing it.** When customers wait and ten more places are worth it, the shop's own spare cash goes first. Then the founder adds savings of their own, down to what they want to keep for themselves. The bank is asked for the rest. If it says no, nobody's money moves.
- **Closing.** After the first year, an owner whose shop leaves them less than an ordinary wage for 13 to 52 weeks in a row, longer for patient owners, pays everyone in full and closes it. The event is `firm_closed` with the reason `closed_by_owner`, and it does not count as a bankruptcy.

**Owners open another shop** (`income_first` only; `backend/second_shops.py`). Someone who already has a business, landlords included, can open one more.

- **When.** They have $10,000 (`owner_cushion_min`) beyond the savings they want and next week's bills. Every shop of theirs is doing well: no survival mode, no unpaid wages, no saving for space, and at least an ordinary wage left last week. The keenest wait one year since they last opened or lost a shop, the most contented three (`second_shop_wait_weeks_range`).
- **Where.** In a trade where at least half of the private shops are crowded: they have turned people away for weeks and, in Services, every place for staff is filled. Nobody opens a second shop in a trade where their own still has room to grow, and a Services shop always does, because more places cost less than a new shop. A trade without any private shop is left to newcomers. Nobody opens another shop in a trade where the shops they own, even in part, sold a quarter of all units last week (`another_shop_share_limit`). The public shops count toward the whole. The limit does not stop a shop they have from growing.
- **Why.** The new shop should leave them an ordinary wage. Someone with a shop in that trade goes by what it makes. Anyone else guesses as a founder does. One person can run only one shop, so whoever runs one already hires a manager for the new one, and it has to earn three ordinary wages more.
- **How.** They pay for it themselves, without a loan. The manager is the person with the most years in the trade who has no business, no share in the bank and no shop to run. If there is nobody like that, the shop does not open. A manager gets up to three times what the middle one of the staff earns, as far as the shop's cash goes. The owner pays it before taking anything out, counts it when deciding whether to go on, and builds it into a Services price, which counts on at least five of the staff as every small shop's does. It does not decide how many staff are worth having. While they run it they do not open a shop of their own. The new shop gets its owner's character and, in the same trade, the price, quality and lessons of the old one. How productive its staff are is still luck. Two shops of one owner are not rivals.
- **How many.** At most one a week in the whole town. It comes on top of `target_firms_per_1000_households`, so no newcomer loses a place. The closing rule above holds for it too.

**Running a shop is work** (`income_first` only, after warm-up; `backend/shopkeepers.py`). This is about whoever runs a private Food or Services shop that has staff, a founder or a hired manager. A shop that stands empty is no work, so its owner looks for a job and gets the benefit like anyone else.

- **Quitting the day job.** They keep a job they have while the shop is small. Once the shop has paid them more than both that job and what an ordinary private shop offers for 4 to 13 weeks in a row (`CONFIG.households.day_job_weeks_range`, longer for careful people), they quit. One week that pays no more starts the count again. The event is recorded as a layoff with the reason `runs_own_shop`. Doctors and residents stay.
- **Going back.** Someone who only runs a shop does not look for a job. Once the shop has paid them less than that ordinary offer for as many weeks in a row, they look for one, settle for the ordinary offer and keep the shop. Weeks from when they still had a job count too, so someone who loses the job they lived on looks at once.
- **No benefit.** They get none, and no money is set aside for it. They do not count as out of work in any rate, in their own worry or in their credit score. They keep their skill and gain experience in the shop's trade.
- **Tax.** What the shop pays them is taxed as a wage, together with the wage from a day job. The shop pays the full amount, the treasury gets the tax and they get the rest.
- **Shopping, rent and loans.** The shop pays them after the week's shopping, so the money counts as ordinary pay at the next shop. It also counts as income when they look for a home or ask for a small loan.

That founders often keep a job and move over in steps is well known (Folta, Delmar and Wennberg, 2010, "Hybrid Entrepreneurship"). The number of weeks is a simulator choice.

On `income_late` and `legacy`, runs match the earlier behavior exactly. The numbers behind these rules are in `CONFIG.firms`, except the weeks before a change of work.

## Labor Market

The default matcher is `fast`; the legacy matcher remains available for comparison.

Configuration:

```env
ECOSIM_LABOR_MATCH_MODE=fast
ECOSIM_COMPARE_LABOR_MATCH=0
ECOSIM_COMPARE_LABOR_MATCH_STRIDE=1
ECOSIM_LABOR_DIAGNOSTICS=0
ECOSIM_LABOR_DIAGNOSTICS_STRIDE=10
```

Current matching behavior:

- incumbent jobs are retained unless a layoff or successful job switch changes the relationship
- work-ineligible households are excluded
- job seekers are filtered by reservation wage and medical-only status
- candidate priority favors higher skill, with deterministic tie-breaking; private Food and Services shops on `income_first` rank applicants by [value for the pay](#firms) instead
- actual wages include skill and category-experience premiums
- unfilled vacancies record diagnostic reasons such as no searchers or reservation wages above offers

The warehouse and metrics path expose labor diagnostics such as unemployed-not-searching, wage-ineligible seekers, forced-search adjustments, and reservation-clamp adjustments.

## Goods, Housing, And Healthcare

Goods market:

- Food and Services clear through the goods-market path.
- Services are treated as current-tick capacity rather than stored household inventory.
- Households use bounded awareness pools, price/quality preferences, and stochastic noise when choosing firms.
- Sector subsidies reduce household payment when the government has remaining subsidy budget.

Housing:

- Housing clears through a rental-market path separate from ordinary goods clearing.
- On the default (legacy) payment path an existing tenant pays the Housing firm's current posted rent each week (`labor_market.rent_tracks_posted_price`, default true), and planning reserves that same amount before shopping. Named payment arms renew leases against the posted ask on a 52-week term instead. On both paths collected rent counts as the Housing firm's revenue for profit tax and dividends (`labor_market.rent_booked_as_revenue` on the legacy path).
- Rent affordability, vacancies, evictions, repairs, occupancy pressure, rent stabilization, and housing expansion are tracked.
- On the named payment arms, unpaid rent is a debt from one cent up. A smaller shortfall counts as paid each week, so it never adds up, starts no notice and is not in the arrears count. A tenant who owes a cent or more gets notice that week and loses the home if a debt of that size is still there two weeks later.
- Housing unit expansion can use self-financing or bank loans depending on state.

Healthcare:

- Healthcare is queue-based and non-storable.
- Households enqueue healthcare requests based on health status and planned visit schedules.
- Healthcare firms process visits up to labor-based capacity, with resident/doctor capacity differences.
- Healthcare firms do no R&D (unconditional owner decision). By default, visit pricing uses the doctors' wage bill divided by all visit slots plus a 15% after-tax margin; baseline warmup and capital investment keep their existing rules.
- `CONFIG.firms.fix_healthcare_price_covers_payroll` is an experimental switch, **False by default** in library config and inherited by server sessions and town policy presets. Explicit `True` spreads payroll over smoothed requests capped at slots, limits weekly price changes to 15%, prices visit slots during warmup and excludes healthcare capital purchases. The prior evidence panel found worse household access and wellbeing with this switch on; it is not a household-safe default and adds no subsidy.
- Payment can use cash, accessible deposits, government subsidy, or medical loans.
- Denied visits and completed visits are emitted as healthcare events.

## Government

The government owns the policy surface implemented in [`backend/policy_schema.py`](../backend/policy_schema.py). It collects taxes, applies transfers and subsidies, manages public works, runs fiscal investments, tracks fiscal pressure, applies bailouts, and records policy state for the UI and warehouse.

Policy choices can come from:

- manual runtime controls in the frontend
- automatic rule-based stabilizers
- the live LLM government when enabled
- offline LLM runners and benchmark tools

When the live LLM government is enabled, deterministic rule-based policy adjustment is bypassed so policy choices come from the model plus mechanical validation and application code.

**Treasury books.** Every dollar that enters or leaves the treasury is in one of three weekly totals, and the change in treasury cash equals revenue minus spending plus financing:

- **Revenue** (`gov_revenue_this_tick`): wage, profit, price-ceiling, property or land, and investment taxes; the random 0-20% tax on money routed to the misc pool (`gov_pool_tax_this_tick`); the tax on an exiting provider's project payment (`gov_exit_tax_this_tick`); and cash a negative demand shock takes in on the named payment sequences (`gov_shock_receipts_this_tick`).
- **Spending** (`gov_spending_this_tick`): transfers, public investment, subsidies, stimulus, bailouts, public works, public grocer pay, loan guarantees, debt interest, legacy exit deficits, rent relief (`gov_rent_relief_this_tick`), covered care (`gov_covered_care_this_tick`), Services project payments (`gov_services_project_this_tick`) and positive demand shocks (`gov_shock_payments_this_tick`).
- **Financing** (`gov_financing_this_tick`): public debt borrowed and repaid, treasury loans paid out (`gov_loans_issued_this_tick`) and everything borrowers pay back on treasury loans, interest included (`gov_loan_repayments_this_tick`). It does not enter fiscal pressure. A bailout is a loan, but its payout stays in spending and only its repayment is financing.

Fiscal pressure changes `spending_efficiency`, which scales what infrastructure and technology spending achieves. With both set to `none`, as a town starts, it changes only the reported books and what an AI government reads.

Public debt (`government.public_debt_enabled`, default on; with it off the treasury behaves exactly as before):

- **Borrowing.** After its weekly spending, a treasury with negative cash borrows from the bank, up to the bank's lendable cash (reserves above the reserve requirement), and only when `BankAgent.can_lend()` is true. `public_debt_borrow_target` sets how much: `"buffer"` (default) borrows back to the working balance below, and while debt is owed also tops cash up to it; `"zero"` borrows back to $0 of cash and stays a valid setting. The loan moves bank reserves to the treasury, so no money is created. Any part the bank cannot lend stays as negative treasury cash. Without a bank nothing is borrowed.
- **Legacy only.** The `income_first` and `income_late` sequences ration outlays to free treasury cash, so their treasury never goes negative and never borrows.
- **Interest.** Each week debt is owed, the treasury pays `public_debt` x (the bank's current lending rate + `public_debt_risk_premium` x annualized debt/GDP) / 52 to the bank, before the bank pays deposit interest. Nothing changes the bank's rate during a run yet (3% by default), so the debt rate moves only with debt/GDP. The reported rate is 0 with no debt.
- **Repayment.** While debt is owed, treasury cash above `public_debt_cash_buffer_weeks` (1) weeks of last week's government spending repays principal, and the misc bond buy is skipped. Turning the flag off mid-run stops new borrowing only: existing debt keeps paying interest and is repaid from surplus. Borrowing, interest and repayment also run with `stabilization_disabled`.
- **Bank books.** The loan is the treasury's `public_debt` and the bank's `public_debt_held`; `BankAgent.loan_book`, `total_assets` and `equity` include it. The deposit-rate rule's thin-loan-book test reads `loan_book`, so a bank holding public debt pays a different deposit rate than one with the same reserves and no public debt.
- **Where the interest goes.** The bank pays depositors its deposit rate (a fraction of a percent a year) and has no owner, dividend or expense, so most interest stays in reserves, where it is lent back to the treasury while the deficit lasts.
- **The lending limit.** Loan proceeds are spent and much of the money comes back as deposits, so a bank can lend more over time than its starting reserves; the limit binds only once reserves fall to the reserve requirement. In a long deep-deficit run reserves fall in every seed and the limit can bind (see the CHANGELOG entry).
- **Spending and reporting.** Spending gates still read cash: the LLM government's spending guard (fires on negative cash or debt/GDP >= 1), the sector-subsidy cap (at most 2% of cash), public-works startup affordability and the cash-limited programs. So the government may spend while borrowing. Under `"zero"`, cash is about $0 when the cash-limited programs run, so they spend nothing; under `"buffer"` (the default) the working balance is there for them. The LLM government may also cut wage and profit taxes while borrowing. Spending increases and tax cuts share one guard: an unfunded overdraft (cash below zero after financing) or debt/GDP >= 1. With the flag off that guard is cash below zero, as on main. Reporting reads the net position, cash minus public debt (`fiscal_guards.treasury_net_position`): the dashboard fiscal balance, `deficit_ratio`, the warehouse `fiscal_stress_score`, the LLM government's fiscal mode, its prompt (debt, interest and rate, borrowing and repayment, the 13-week debt trend), its policy memory (change in debt and net position after each decision) and the run summaries. The rule-based comparison government (`run_government_control_compare.py`) reads the net position for its austerity rule and adds no fiscal rule of its own. With the flag off and no debt owed, the prompt, memory and summaries show no debt lines, as on main. Interest moves treasury cash to bank reserves and so to bank equity; it does not remove money from the economy.
- **Town Run screen.** `curated.townHallCash` is treasury cash minus public debt, so the existing red IOU and "owes" amount show a net debt even when borrowed money leaves cash in the bank. With borrowing off and no debt owed it is the same cash projection as main. Fiscal balance is the change in net position, so borrowing and repayment are financing rather than revenue or spending. No classic-dashboard UI or separate financing frame fields are added (owner-approved 2026-10-22).

## Bank And Credit

The standard dashboard economy includes a `BankAgent`. The bank tracks cash reserves, deposits, active loans, lending capacity, credit scores, interest income, deposit interest, defaults, repayments, and loan loss provision.

Current bank-integrated paths include:

- household deposit sweeps and withdrawals
- deposit interest, constrained by bank profitability/reserves
- firm capital loans
- service infrastructure loans
- housing expansion loans
- working-capital bridge credit
- consumption loans
- medical loans
- repayment collection and default handling
- firm and household credit score updates

**Everyday banking** (`CONFIG.households.everyday_banking`, default on, `income_first` only; `backend/household_banking.py`). At the end of each week a household keeps next week's money as cash, which is what it just spent on shopping (or its minimum food, if that is more) plus its rent, and banks the rest. It takes money out again when the week's shopping, rent, loans or doctor cost more than its cash, up to 90% of its deposit each time. Business profits its owners receive after banking are banked a week later. These rules count that money too: the highest price a household accepts, the pay it settles for when out of work, finding a home, starting a firm and paying for bad luck. So do the reported wealth figures (Gini, percentiles, shares), the count of households below the poverty line and the savings on household cards; `total_household_cash` is still cash alone. With the switch off, and on the other sequences, a household keeps 3 to 10 weeks of spending (at least $50 a week) as cash, banks a part of the rest, and those rules and figures read cash alone.

**An owned bank (payment sequences, on by default).** Towns on `income_first` or `income_late` start with a bank that three randomly chosen families own (`backend/owned_bank.py`, `payment_owned_bank_enabled`). The `legacy` sequence keeps the ownerless bank.

- **Starting cash:** $700 per household instead of $1,500.
- **Lending:** a firm asks the bank first and may owe up to 26 weeks of revenue. If the bank refuses, it can still lend with a town hall guarantee covering `payment_loan_guarantee_share` (80%) of lost principal. The town hall no longer lends its own cash as the fallback. A recent default, unpaid wages or thin reserves still block a loan. Set the share to 0 for a town with no guarantees.
- **Rates:** funding cost, plus 1% running cost, plus a 2% margin, plus the loss the bank expects to carry, capped at 20% a year. The assumed yearly chance of default runs from 2% at a perfect score to 27% at zero, with 70% of the loan lost.
- **Savers:** they receive 40% to 80% of recent profit, more when spare cash is short, up to 8% a year.
- **Owners:** each week they split what is left as dividends. Losses are earned back first, and equity must stay at or above 12% of assets.
- **When the town hall is short:** an unpaid guarantee stays owed and is collected in later weeks.

These default, cost and margin numbers are simulator choices, not measurements.

The engine keeps fallback paths for runs where `bank` is `None`.

## Household Cushions

On `income_first`, each household saves toward its own cushion, measured in weeks of its own minimum food and rent (`backend/household_cushion.py`, `CONFIG.households.personal_cushion`, on by default). Rent and loan payments come out of the money it does not take to the shops, so savings grow only when it holds back more than its bills.

- **Below the cushion:** part of the week's income is held back, less as the cushion fills. A carefree household holds back less than its rent, so it lives week to week.
- **Above it:** the household shops with its whole income and a small weekly share of the excess, and its bills draw the excess down.
- **Payouts count as pay.** What a business, the bank or the clinic paid a household last week (`last_week_payout`) is partly put away: 10% by the least patient and 50% by the most (`payout_saved_range`). The rest is added to this week's budget, less the share of pay the household holds back below its cushion. The budget from its other money is worked out as if that part were not there, and a payout never makes the budget smaller than the same money would as savings. What a closing shop returns does not count, and a manager's pay counts in full, like a wage. The range follows how much high earners in the US save (Dynan, Skinner and Zeldes, 2004). Using it weekly and by patience is a simulator choice.
- **When income drops** more than 20% below its usual spending, savings cover part of the gap. Usual spending leaves out what payouts added, so nobody draws on savings to keep that up.
- **Minimum food** always comes first, from savings if needed.
- **Worry** raises the cushion people want and slows how fast they spend what is above it. The town's part follows how many are out of work and how fast that has risen over the past year, in equal halves. With `CONFIG.households.own_job_worry` (default on), it is only half of a household's worry. The other half is the risk to its own job: full when out of work or just hired, fading to nothing over a year in the job, and at least 0.4 for 13 weeks after an employer loses 5% or more of its workers in a week. Moving straight to another employer starts the year again but is not counted as a layoff. Worry lasts as long as unemployment stays high, and it never raises spending, so a slump can deepen. Reviving demand is left to government policy.
- **Hard times leave a mark** (`CONFIG.households.hard_times_memory`, default on, part of `own_job_worry`): each household remembers, as `hard_times`, the share of its weeks spent out of work with less saved than it wanted. The memory fades over about five years, and 2.5 times it (at most 1) is the least it worries about its own job, so someone back in steady work after a long spell keeps spending a little less and saving a little more. Weeks out of work with a full cushion do not count.
- **Owners** (`CONFIG.households.owners_count_as_working`, default on, part of `own_job_worry`): someone without a job who owns a firm or the bank does not worry like someone who lost a job.
- **Trading down** (`CONFIG.households.trade_down`, default on): the emptier the cushion, the more a household picks Food and Services shops it knows by price, scaled by its own `price_sensitivity`, and the less by quality. The split between food and services does not change, so the same money buys more.

Traits a household already has decide the details: `saving_tendency` sets the size of the cushion (1 to 12 weeks when nobody is worried), `frugality` how slowly spare money is spent, and `quality_lavishness` the lean between services and food. The weekly shop no longer sets aside a share for housing, because rent has already been paid as a bill.

This replaces the income-share budget there, including `crisis_mpc_boost`, which raised everyone's spending above 25% unemployment. With the switch off, and on the other payment sequences, budgets are as before. The ranges are simulator choices, not measurements.

Seeing a doctor is separate from the cushion. On `income_first`, `CONFIG.households.care_attitude` (default on) lets `healthcare_preference` decide how readily a household goes to a visit that is due: the most willing go as soon as money allows, and the least willing have 30% of that weekly chance. Someone at or below their critical health goes at once.

## LLM Government

The LLM government observes compact macro, sector, fiscal, shortage, and prior-decision context. It does not receive raw household or firm records. Its proposed changes are validated against `policy_schema.py`, rate-limited, grouped where needed, and separated into accepted/rejected changes.

Default scheduling is configured in `CONFIG.llm`: decisions occur on an interval, after warmup/start gates, and are run outside the tick phase in a background task. Completed decisions are applied before a later tick begins.

## Warehouse And Diagnostics

When persistence is enabled, the server records:

- run metadata and policy config
- tick metrics and sector metrics
- firm snapshots
- sampled household snapshots
- tracked household history
- labor and healthcare events
- policy actions
- decision features
- tick diagnostics
- sector shortage diagnostics
- regime events
- full LLM government decisions

The live decision context is also available in memory through `GET /decision-context/live?session_id={session_id}`, even before warehouse batches flush. The session ID is sent to the WebSocket client in the initial `SESSION` message.

## Important Defaults

| Setting | Current default |
|---|---|
| Tick length | 1 week |
| Ticks per year | 52 |
| Warmup ticks | 10 |
| Setup households | 1000 in frontend/server default |
| Setup private-firms setting | 5 per setup input, redistributed by factory rules |
| Labor matcher | `fast` |
| Household snapshot stride | 5 warehouse ticks |
| Direct local warehouse | disabled unless `ECOSIM_ENABLE_WAREHOUSE=1` |
| Docker warehouse | enabled SQLite runtime volume |
| Live LLM government | disabled by default |
| Tax lever max LLM step | 0.05 per decision |

## Observed inflation and annual private pay

`CONFIG.inflation.enabled` (default `True`) switches the inflation model. When on, the economy observes opening posted prices each post-warm-up week, right after the random shocks and before any firm plans, into a bounded consumer price index (`Economy.consumer_prices`; metrics `consumer_price_index`, `inflation_annual`, `inflation_annual_available`, `mean_real_wage`; live frame `inflation`, `avgRealWage`). Legacy private Food/Services firms (non-baseline, post-warm-up; `FirmAgent.annual_wage_control`) replace the weekly wage rule, the revenue-ratio wage cut and the 50-tick continuing-worker raise with a firm-specific 52-week review (`Economy.wage_reviews`): observed inflation since the last review, capped at 10% and limited by revenue after debt service and an eight-week cash payroll reserve, plus a 2% distress cut at most once a year. Offers keep the policy minimum wage, the config floor and the 1.5x benefit floor. Phase 9 applies the review's contract change to next week's contracts and both employment mirrors; current earned payroll remains frozen. When off, the index stays at 100 (`inflation_observed` 0) and the older weekly rules and the disabled-stabilizer 2%/week price escalator apply. See [the runnable scenarios](testing/inflation-scenarios.md) for definitions, assumptions and limits.
