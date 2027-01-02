# Food staff quality in capacity, and the benefit in the wage floor

> **Correction.** Do not use the B and AB results at the low minimum wage, or the rows that compare the neutral minimum wage with the low one for B and AB. My setting also applied during warm-up, so public shops could not hire at $25 and the town had no food for weeks. That famine, not the benefit rule, explains the lower health and some of the other differences. [Round 2](ROUND2.md) starts the rule after warm-up and replaces these results. The A results are not affected.

I tested two rules that can make a policy look as if it does nothing. Both alternatives are off by default. Nothing here is a change to ship.

- **A, `firms.food_staff_raise_capacity`.** Skill, experience, wellbeing and infrastructure raise what a Food shop's staff can make. Today they speed up planned output, which is then capped at what the same number of basic workers could make.
- **B, `households.benefit_decides_job_offers`.** The minimum wage is the only legal floor. Someone out of work turns down a job whose take-home pay does not beat the benefit by their own margin (2% to 20%). Today no private Food shop may offer less than 1.5 times the benefit, which is $45.

Setup: `income_first`, 1,000 households, 208 weeks, seeds 42, 43 and 44, 48 runs. "High" infrastructure is $2,000 a week; the low and neutral minimum wages are $25 and $36. Numbers are averages of weeks 105 to 208 unless they say otherwise. Three values are always seeds 42 / 43 / 44. With both settings off, every state digest I compared matches main on all three payment sequences (`identity.csv`). Money drift stayed below $0.00001 in every run.

## Are the two reports right?

- **A, yes.** The cap is in `_calculate_experience_adjusted_production`, and pay still rises with skill and experience. It came in with the December 2025 equilibrium commit (`e77682a4`), which gives no reason. When owners began to choose their staff, output was left alone on purpose, so that making skill count could be its own decision. On main, private Food staff are 1.6 times a basic worker without infrastructure.
- **B, yes, and more strongly than reported.** In weeks 105 to 208 practically every private Food offer on main is on the $45 floor. The code's reason for the 1.5 is that a job should always beat the benefit. The same commit added it. Services shops only follow the minimum wage here.

## Answers

**A: the rule hides infrastructure in Food. I would change it, but not at this strength.** On main, $2,000 a week lifts productivity by 15% and Food output by about 1%, with one of six pairs going the other way. With A it lifts output by about 7% and cuts the price by about 11%, in all six pairs. But A also lets in all of today's staff quality at once, which is about 1.6 times a basic worker, so the whole Food trade shifts: 35% more food, prices down 43%, 23% fewer staff.

**B: offers do respond to unfilled jobs, but shops forget within a week or two, so the floor still decides the usual offer. I would not adopt B as built.** On main the offer practically never moves: the median is $45 in every seed, at both minimum wages. With B and the low minimum wage, a shop whose pay was refused raises its offer the next week about 60% of the time. Then the rule for weeks with unemployment above 5% cuts offers by up to 15% a week, and the offer is usually back on the floor before it reaches what people ask.

## What each policy does in each arm

Average of six matched pairs in bold, then the pairs: seeds 42, 43, 44 with the first setting of the other policy (low minimum wage, or no infrastructure), then the same seeds with the second.

| Policy change | Arm | Food made | Food price, $ | Food offer, $ | Private Food staff | Unemployment, points |
|---|---|---|---|---|---|---|
| High infrastructure against none | main | **+53** (+51, +58, +116, -71, +124, +39) | **-0.02** (-0.05, +0.09, -0.15, +0.00, -0.01, +0.04) | **+0.0** (+0.0, +0.0, +0.0, +0.0, +0.0, +0.0) | **+3** (+2, +6, +2, +1, +4, +4) | **-3.0** (-1.8, -2.3, -4.0, -1.9, -4.1, -4.1) |
| High infrastructure against none | A | **+353** (+78, +536, +354, +296, +564, +291) | **-0.30** (-0.41, -0.31, -0.21, -0.29, -0.15, -0.45) | **+0.0** (+0.0, +0.1, +0.0, +0.0, +0.0, +0.0) | **-8** (-20, -3, -3, -10, +5, -16) | **-1.2** (-0.2, -1.1, -0.4, -3.1, -3.2, +0.7) |
| High infrastructure against none | B | **+34** (-28, +53, +12, +133, +72, -35) | **+0.04** (+0.07, +0.13, +0.05, -0.02, +0.13, -0.13) | **+0.4** (+0.0, +1.2, +1.4, +0.0, +0.0, -0.3) | **+0** (-10, +1, -2, +4, +14, -8) | **-0.3** (-0.4, -1.5, +0.3, -0.4, +0.2, -0.3) |
| High infrastructure against none | AB | **+324** (+334, +152, +415, +541, +133, +369) | **-0.21** (-0.16, -0.17, -0.19, -0.23, -0.24, -0.25) | **+0.7** (+3.4, +0.6, +0.2, +0.2, -0.1, -0.1) | **-12** (-18, -16, -7, -5, -20, -6) | **-0.5** (-0.7, -1.2, +0.8, -2.5, +1.4, -0.7) |
| Neutral minimum wage against low | main | **+68** (+246, -17, +41, +125, +49, -35) | **+0.06** (+0.03, +0.11, -0.03, +0.09, +0.02, +0.16) | **+0.0** (+0.0, +0.0, +0.0, +0.0, +0.0, +0.0) | **+5** (+13, +2, +1, +12, +0, +4) | **+0.7** (+0.4, +1.4, +1.4, +0.2, -0.4, +1.4) |
| Neutral minimum wage against low | A | **-82** (-69, -324, +55, +150, -296, -7) | **-0.04** (-0.08, -0.18, +0.13, +0.04, -0.02, -0.11) | **-0.0** (+0.0, +0.0, +0.0, +0.0, -0.1, +0.0) | **-5** (-8, -16, +5, +3, -7, -8) | **+0.8** (+3.1, +3.1, -1.8, +0.2, +1.1, -0.7) |
| Neutral minimum wage against low | B | **-450** (-679, -360, -378, -519, -341, -424) | **+0.27** (+0.22, +0.30, +0.42, +0.14, +0.31, +0.23) | **+9.3** (+7.3, +10.8, +11.1, +7.4, +9.6, +9.4) | **-44** (-58, -50, -35, -44, -37, -40) | **+3.2** (+2.6, +2.5, +3.9, +2.6, +4.1, +3.4) |
| Neutral minimum wage against low | AB | **-349** (-566, -302, -249, -358, -320, -296) | **-0.01** (+0.08, +0.00, -0.03, +0.02, -0.07, -0.09) | **+9.4** (+9.3, +9.9, +11.2, +6.1, +9.3, +10.8) | **-19** (-28, -17, -19, -15, -20, -18) | **+0.8** (+1.8, -0.6, +1.5, -0.1, +2.0, +0.0) |

## Do offers respond to unfilled jobs?

Weeks 53 to 207, each private Food shop, and its offer the week after.

| Arm | Minimum wage | What happened to the openings | Shop-weeks | Raised next week | Cut next week | Average change | Already on the floor |
|---|---|---|---|---|---|---|---|
| main | low | unfilled, pay refused | - / - / 3 | - / - / 67% | - / - / 0% | - / - / +2.77 | - / - / 100% |
| main | low | unfilled, nobody to hire | 121 / 121 / 137 | 0% / 0% / 0% | 0% / 0% / 0% | +0.00 / +0.00 / +0.00 | 100% / 100% / 100% |
| main | low | all filled | 235 / 223 / 260 | 0% / 0% / 0% | 0% / 0% / 0% | +0.00 / +0.00 / -0.02 | 100% / 100% / 100% |
| main | low | no openings | 4494 / 4622 / 4364 | 0% / 0% / 0% | 0% / 0% / 0% | +0.00 / +0.00 / +0.00 | 100% / 100% / 100% |
| main | neutral | unfilled, nobody to hire | 97 / 144 / 143 | 0% / 0% / 0% | 0% / 0% / 0% | +0.00 / +0.00 / +0.00 | 100% / 100% / 100% |
| main | neutral | all filled | 299 / 266 / 311 | 0% / 0% / 0% | 0% / 0% / 0% | +0.00 / +0.00 / +0.00 | 100% / 100% / 100% |
| main | neutral | no openings | 4516 / 4330 / 4370 | 0% / 0% / 0% | 0% / 0% / 0% | +0.00 / +0.00 / +0.00 | 100% / 100% / 100% |
| B | low | unfilled, pay refused | 1334 / 1417 / 1573 | 60% / 58% / 62% | 22% / 24% / 22% | +1.21 / +1.12 / +1.19 | 45% / 47% / 44% |
| B | low | unfilled, nobody to hire | 62 / 43 / 54 | 52% / 19% / 0% | 39% / 58% / 76% | -1.37 / -3.39 / -4.62 | 10% / 23% / 24% |
| B | low | all filled | 194 / 145 / 170 | 14% / 8% / 5% | 76% / 90% / 94% | -3.59 / -4.66 / -4.87 | 1% / 0% / 1% |
| B | low | no openings | 3531 / 3004 / 2972 | 15% / 4% / 3% | 13% / 10% / 12% | -0.22 / -0.20 / -0.26 | 67% / 86% / 84% |
| B | neutral | unfilled, pay refused | 79 / 89 / 89 | 67% / 64% / 65% | 4% / 7% / 0% | +0.34 / +1.28 / +1.53 | 89% / 90% / 98% |
| B | neutral | unfilled, nobody to hire | 95 / 108 / 110 | 0% / 0% / 0% | 5% / 1% / 9% | -0.03 / -0.00 / -0.20 | 95% / 99% / 91% |
| B | neutral | all filled | 315 / 289 / 353 | 0% / 1% / 4% | 12% / 16% / 12% | -0.07 / -0.34 / -0.28 | 88% / 83% / 83% |
| B | neutral | no openings | 4355 / 4372 / 4027 | 0% / 0% / 2% | 0% / 0% / 1% | +0.00 / -0.00 / -0.00 | 100% / 100% / 96% |

One shop shows the loop (B, low minimum wage, no infrastructure, seed 42, shop 16, 47 or 48 staff). People asked for about $34.70. Its offers in weeks 105 to 118 were 29.80, 25.33, 25.00, 29.87, 25.39, 25.00, 29.93, 25.44, 25.00, 29.93, 25.44, 25.00, 29.94, 25.45. It closes half the gap after a refusal, plans no hires the next week, and the cut wipes out the raise. It filled one job in those 14 weeks.

At the neutral minimum wage, $36 already beats the benefit line of most people, so few refuse and 89% to 99% of offers sit on that floor. There B replaces a $45 floor with a $36 one.

## Do the choices of households and firms explain it?

| Result | Explained by choices? | What would prove me wrong |
|---|---|---|
| A: more food, lower price, fewer staff | Yes. Owners see each worker makes more, need fewer for the same sales, and their cost per unit and their price fall. People buy more at the lower price. | The price stays down when the staff multiplier is scaled so its average is 1. Then something other than productivity moved it. |
| A: infrastructure now shows in output and price | Yes, through the same owner decisions. | A town where the lever is set but the multiplier is held at 1 shows the same gain. Then it is the spending, not productivity. |
| Main: infrastructure lowers unemployment by 3 points, in all six pairs | Not traced. Food output hardly moves, so it is not Food productivity. It may be the $2,000 a week being spent. | The drop goes away with the same spending and the multiplier held at 1. |
| Main: the minimum wage does nothing to Food offers | No. It is the $45 rule. Nobody chooses it. | A main town with a benefit low enough to put 1.5 times it under $25 still shows equal offers. |
| B: the offer is raised after a refusal | Yes. The shop sees the pay people asked for and goes halfway, as far as it can afford. | The raises are as common in weeks when nobody refused. They are not: 3% to 15% with no openings. |
| B: the offer falls back to the floor | No. It is a fixed weekly cut that ignores how hard the last job was to fill. | Offers still sit on the floor after the cut is switched off for shops with a recent refusal. |
| B: lower unemployment, more Food staff | Partly. Cheaper staff are worth hiring, and fewer are let go. Unemployment fell in all 12 pairs. | The gain goes away when public employers can fill their jobs. |
| B, low minimum wage: household money up, rents down | No. Public employers offer the minimum wage and do not raise it, so they cannot hire. See below. | Money still doubles with a landlord that can hire. |

## What each alternative fixes and breaks

**A fixes:** infrastructure, and staff quality that shops already pay for, now show in what Food shops make. Fewer households run short of food (12 of 12 pairs).

**A breaks:** the size of the Food trade. Prices fall in all 12 pairs, Food spending per household falls 23%, there are about 2 fewer private Food shops out of 16, and the treasury holds about $270,000 less. Closures barely change. Unemployment does not move clearly (5 of 12 pairs up). Shops still want more than their staff can make in 58% of weeks, against 62% on main, so the cap is higher rather than gone.

**B fixes:** the minimum wage now reaches Food. Going from low to neutral raises the median offer by $9, and takes away about 44 Food jobs, 450 units of output and 3.2 points of employment, in all six pairs.

**B breaks:** at the low minimum wage 11 to 18 Food jobs a week go unfilled, against about half a job on main, and more Food shops close. The treasury holds about $500,000 less. Public employers get stuck too. In one pair of towns I looked at by sector (seed 43, weeks 80 to 130), 10.5 of the landlord's 10.5 weekly openings went unfilled, its staff fell from 51 to 41 and rent from $13.52 to $11.18, and public Services shops went from 6 staff to none. Average health also fell, from 0.71 to 0.61 in that pair, and by about 0.05 in every seed with the low minimum wage. The cause was the food shortage during warm-up (see the correction at the top).

**A with B** keeps both effects: infrastructure adds about 320 units and the minimum wage moves the offer by $9. It also keeps both problems.

## Recommendation

- **A: take the principle, scaled.** Divide the staff multiplier by about 1.6, its usual value in these towns, so that an ordinary shop makes what it makes now and only better or worse staff and infrastructure move it. I have not run that version. It needs the same grid before a decision.
- **B: keep the $45 rule until the weekly cut is fixed, then test again.** A shop should hold an offer that people refused, or that only just filled a job, instead of cutting it the next week. Public employers also need a way to raise an offer nobody takes. Until then, a low or neutral minimum wage cannot show anything in Food offers on main, because both are under $45.

## Results by seed

### Infrastructure none, minimum wage low

| | main | A | B | A with B |
|---|---|---|---|---|
| Food made a week | 3,631 / 3,533 / 3,586 | 5,099 / 4,762 / 4,568 | 4,457 / 4,198 / 4,277 | 5,879 / 5,434 / 5,232 |
| Food sold a week | 3,645 / 3,546 / 3,601 | 5,103 / 4,778 / 4,577 | 4,475 / 4,216 / 4,292 | 5,886 / 5,450 / 5,245 |
| Average Food price, $ | 4.41 / 4.28 / 4.81 | 2.67 / 2.71 / 2.91 | 3.58 / 3.41 / 3.79 | 2.29 / 2.32 / 2.66 |
| Shop-weeks wanting more than staff can make, % | 66 / 60 / 63 | 55 / 56 / 60 | 62 / 71 / 73 | 59 / 57 / 67 |
| Shop-weeks at the staff cap, % (see note) | 77 / 69 / 73 | 14 / 16 / 16 | 72 / 79 / 80 | 33 / 39 / 42 |
| Private Food staff | 193 / 191 / 211 | 166 / 162 / 164 | 274 / 267 / 277 | 215 / 204 / 208 |
| Median Food offer, $ | 45.0 / 45.0 / 45.0 | 45.0 / 45.0 / 45.0 | 28.7 / 25.2 / 25.2 | 26.7 / 26.1 / 25.0 |
| Median Food pay, $ | 54.5 / 54.8 / 53.7 | 56.0 / 55.7 / 53.7 | 39.7 / 39.0 / 38.4 | 38.8 / 38.7 / 37.8 |
| Offers on the legal floor, % | 100 / 100 / 100 | 97 / 100 / 100 | 49 / 71 / 67 | 61 / 65 / 75 |
| Food openings a week | 2.4 / 2.4 / 3.2 | 1.8 / 1.7 / 2.3 | 13.7 / 12.0 / 18.7 | 9.0 / 11.5 / 11.2 |
| Food jobs unfilled a week | 0.4 / 0.6 / 0.6 | 0.2 / 0.5 / 0.3 | 12.6 / 11.4 / 17.8 | 7.9 / 10.5 / 10.0 |
| Food hires a week | 3.8 / 3.3 / 4.0 | 3.0 / 2.5 / 3.3 | 1.1 / 0.6 / 0.9 | 1.1 / 1.1 / 1.1 |
| Food quits a week | 0.16 / 0.14 / 0.13 | 0.12 / 0.16 / 0.09 | 0.28 / 0.12 / 0.13 | 0.24 / 0.21 / 0.13 |
| Unemployment, % | 13.5 / 18.0 / 18.9 | 12.0 / 13.7 / 18.7 | 8.9 / 10.8 / 10.0 | 10.7 / 12.5 / 13.7 |
| Food spending per household a week, $ | 16.1 / 15.1 / 17.3 | 13.6 / 12.9 / 13.3 | 16.0 / 14.4 / 16.3 | 13.4 / 12.6 / 13.9 |
| Households short of food, % | 1.06 / 1.20 / 1.30 | 0.22 / 0.39 / 0.23 | 0.15 / 0.35 / 0.20 | 0.06 / 0.05 / 0.11 |
| Private Food shops closed, 104 weeks | 11 / 9 / 8 | 11 / 11 / 10 | 14 / 13 / 11 | 13 / 14 / 12 |
| Median household money, $ | 290 / 159 / 193 | 334 / 164 / 280 | 561 / 286 / 414 | 643 / 351 / 417 |
| All sales a week, $ | 68,314 / 66,411 / 66,753 | 68,747 / 69,910 / 66,725 | 66,053 / 63,313 / 63,953 | 65,779 / 64,597 / 65,145 |
| Treasury, $ thousand | 2,762 / 2,721 / 2,626 | 2,593 / 2,549 / 2,315 | 2,268 / 2,218 / 2,196 | 2,026 / 1,972 / 1,988 |

### Infrastructure none, minimum wage neutral

| | main | A | B | A with B |
|---|---|---|---|---|
| Food made a week | 3,877 / 3,516 / 3,627 | 5,030 / 4,437 / 4,623 | 3,778 / 3,838 / 3,900 | 5,313 / 5,133 / 4,982 |
| Food sold a week | 3,880 / 3,528 / 3,647 | 5,033 / 4,450 / 4,642 | 3,788 / 3,844 / 3,913 | 5,328 / 5,150 / 4,994 |
| Average Food price, $ | 4.45 / 4.39 / 4.78 | 2.59 / 2.53 / 3.04 | 3.80 / 3.71 / 4.22 | 2.38 / 2.32 / 2.63 |
| Shop-weeks wanting more than staff can make, % | 64 / 65 / 61 | 61 / 70 / 55 | 65 / 68 / 67 | 55 / 57 / 58 |
| Shop-weeks at the staff cap, % (see note) | 76 / 75 / 72 | 19 / 26 / 15 | 78 / 78 / 79 | 20 / 23 / 20 |
| Private Food staff | 206 / 193 / 212 | 157 / 146 / 169 | 216 / 217 / 243 | 187 / 187 / 189 |
| Median Food offer, $ | 45.0 / 45.0 / 45.0 | 45.0 / 45.0 / 45.0 | 36.0 / 36.0 / 36.3 | 36.0 / 36.1 / 36.2 |
| Median Food pay, $ | 54.0 / 54.7 / 53.7 | 55.7 / 56.1 / 53.6 | 43.5 / 43.9 / 42.7 | 44.7 / 44.2 / 43.1 |
| Offers on the legal floor, % | 100 / 100 / 100 | 100 / 100 / 100 | 99 / 98 / 89 | 100 / 95 / 85 |
| Food openings a week | 2.6 / 3.3 / 2.9 | 2.0 / 1.5 / 2.1 | 3.1 / 3.9 / 3.8 | 2.7 / 2.0 / 3.0 |
| Food jobs unfilled a week | 0.4 / 1.2 / 0.7 | 0.4 / 0.5 / 0.3 | 1.0 / 1.9 / 1.5 | 0.9 / 0.6 / 1.5 |
| Food hires a week | 3.4 / 2.7 / 3.0 | 2.7 / 1.7 / 2.9 | 2.2 / 2.0 / 2.4 | 1.8 / 1.4 / 1.6 |
| Food quits a week | 0.12 / 0.04 / 0.04 | 0.17 / 0.10 / 0.11 | 0.11 / 0.12 / 0.10 | 0.12 / 0.12 / 0.15 |
| Unemployment, % | 13.9 / 19.3 / 20.3 | 15.1 / 16.8 / 16.9 | 11.5 / 13.3 / 13.9 | 12.5 / 11.9 / 15.2 |
| Food spending per household a week, $ | 17.2 / 15.5 / 17.4 | 13.0 / 11.3 / 14.1 | 14.4 / 14.3 / 16.5 | 12.7 / 11.9 / 13.1 |
| Households short of food, % | 0.32 / 0.79 / 0.38 | 0.10 / 0.15 / 0.07 | 0.22 / 0.32 / 0.19 | 0.02 / 0.11 / 0.10 |
| Private Food shops closed, 104 weeks | 10 / 8 / 10 | 10 / 8 / 7 | 7 / 8 / 8 | 10 / 11 / 10 |
| Median household money, $ | 273 / 149 / 191 | 333 / 145 / 249 | 291 / 164 / 191 | 334 / 154 / 217 |
| All sales a week, $ | 70,486 / 68,122 / 67,682 | 70,900 / 67,563 / 69,210 | 67,166 / 65,942 / 66,046 | 69,244 / 69,254 / 67,685 |
| Treasury, $ thousand | 2,751 / 2,784 / 2,600 | 2,509 / 2,549 / 2,373 | 2,825 / 2,822 / 2,727 | 2,564 / 2,597 / 2,411 |

### Infrastructure high, minimum wage low

| | main | A | B | A with B |
|---|---|---|---|---|
| Food made a week | 3,682 / 3,591 / 3,702 | 5,176 / 5,298 / 4,922 | 4,429 / 4,250 / 4,289 | 6,213 / 5,586 / 5,647 |
| Food sold a week | 3,694 / 3,601 / 3,724 | 5,178 / 5,309 / 4,935 | 4,450 / 4,260 / 4,293 | 6,220 / 5,597 / 5,661 |
| Average Food price, $ | 4.36 / 4.36 / 4.66 | 2.26 / 2.40 / 2.70 | 3.64 / 3.54 / 3.85 | 2.13 / 2.14 / 2.47 |
| Shop-weeks wanting more than staff can make, % | 65 / 58 / 58 | 57 / 52 / 55 | 70 / 71 / 73 | 61 / 58 / 63 |
| Shop-weeks at the staff cap, % (see note) | 79 / 68 / 72 | 14 / 15 / 13 | 80 / 80 / 82 | 31 / 34 / 36 |
| Private Food staff | 195 / 196 / 213 | 145 / 159 / 161 | 264 / 268 / 276 | 197 / 187 / 201 |
| Median Food offer, $ | 45.0 / 45.0 / 45.0 | 45.0 / 45.1 / 45.0 | 28.6 / 26.4 / 26.6 | 30.0 / 26.7 / 25.3 |
| Median Food pay, $ | 54.7 / 54.6 / 53.6 | 56.4 / 55.3 / 53.4 | 40.0 / 39.3 / 38.7 | 39.4 / 38.8 / 37.7 |
| Offers on the legal floor, % | 100 / 100 / 100 | 99 / 90 / 100 | 47 / 61 / 55 | 48 / 57 / 72 |
| Food openings a week | 2.4 / 2.4 / 2.6 | 1.6 / 1.8 / 2.4 | 14.9 / 12.3 / 16.7 | 7.4 / 9.5 / 11.8 |
| Food jobs unfilled a week | 0.3 / 0.5 / 0.4 | 0.1 / 0.4 / 0.3 | 13.5 / 11.6 / 15.7 | 6.5 / 8.6 / 10.8 |
| Food hires a week | 3.7 / 3.2 / 3.4 | 2.8 / 2.4 / 3.5 | 1.5 / 0.8 / 1.0 | 1.0 / 1.0 / 1.0 |
| Food quits a week | 0.12 / 0.15 / 0.13 | 0.13 / 0.23 / 0.12 | 0.38 / 0.30 / 0.22 | 0.35 / 0.16 / 0.16 |
| Unemployment, % | 11.8 / 15.7 / 14.9 | 11.8 / 12.6 / 18.3 | 8.5 / 9.3 / 10.3 | 10.1 / 11.2 / 14.5 |
| Food spending per household a week, $ | 16.1 / 15.7 / 17.3 | 11.7 / 12.7 / 13.2 | 16.2 / 15.1 / 16.5 | 13.2 / 12.0 / 13.9 |
| Households short of food, % | 0.92 / 1.14 / 0.99 | 0.17 / 0.31 / 0.20 | 0.20 / 0.26 / 0.14 | 0.05 / 0.02 / 0.04 |
| Private Food shops closed, 104 weeks | 10 / 9 / 8 | 9 / 10 / 8 | 14 / 13 / 13 | 10 / 13 / 13 |
| Median household money, $ | 283 / 159 / 218 | 354 / 166 / 264 | 603 / 296 / 476 | 690 / 348 / 432 |
| All sales a week, $ | 69,436 / 70,170 / 69,361 | 69,121 / 72,163 / 67,784 | 66,970 / 65,003 / 66,006 | 67,852 / 66,618 / 66,244 |
| Treasury, $ thousand | 2,529 / 2,508 / 2,432 | 2,285 / 2,246 / 2,016 | 2,019 / 1,975 / 1,877 | 1,730 / 1,725 / 1,697 |

### Infrastructure high, minimum wage neutral

| | main | A | B | A with B |
|---|---|---|---|---|
| Food made a week | 3,806 / 3,641 / 3,666 | 5,326 / 5,002 / 4,915 | 3,910 / 3,910 / 3,864 | 5,854 / 5,266 / 5,351 |
| Food sold a week | 3,822 / 3,646 / 3,678 | 5,337 / 5,018 / 4,922 | 3,914 / 3,925 / 3,882 | 5,865 / 5,271 / 5,364 |
| Average Food price, $ | 4.45 / 4.38 / 4.82 | 2.30 / 2.38 / 2.59 | 3.78 / 3.84 / 4.08 | 2.15 / 2.08 / 2.38 |
| Shop-weeks wanting more than staff can make, % | 62 / 66 / 58 | 62 / 59 / 58 | 65 / 59 / 68 | 56 / 57 / 56 |
| Shop-weeks at the staff cap, % (see note) | 78 / 76 / 73 | 18 / 19 / 14 | 78 / 69 / 83 | 16 / 22 / 17 |
| Private Food staff | 207 / 197 / 217 | 148 / 152 / 153 | 220 / 231 / 235 | 182 / 167 / 183 |
| Median Food offer, $ | 45.0 / 45.0 / 45.0 | 45.0 / 45.0 / 45.0 | 36.0 / 36.0 / 36.0 | 36.2 / 36.0 / 36.1 |
| Median Food pay, $ | 54.0 / 54.6 / 53.7 | 56.2 / 55.5 / 53.6 | 43.6 / 43.8 / 43.0 | 44.5 / 43.6 / 43.1 |
| Offers on the legal floor, % | 100 / 100 / 100 | 99 / 100 / 100 | 98 / 98 / 98 | 86 / 100 / 90 |
| Food openings a week | 2.8 / 2.7 / 3.1 | 1.7 / 1.6 / 2.5 | 4.1 / 3.0 / 3.7 | 2.9 / 1.9 / 3.1 |
| Food jobs unfilled a week | 0.3 / 0.6 / 0.7 | 0.4 / 0.5 / 0.6 | 2.0 / 1.2 / 1.8 | 1.0 / 0.6 / 1.5 |
| Food hires a week | 3.5 / 2.8 / 3.3 | 2.4 / 1.8 / 2.6 | 2.1 / 1.8 / 2.0 | 1.9 / 1.3 / 1.7 |
| Food quits a week | 0.10 / 0.10 / 0.11 | 0.08 / 0.12 / 0.10 | 0.16 / 0.12 / 0.04 | 0.11 / 0.08 / 0.11 |
| Unemployment, % | 12.0 / 15.3 / 16.2 | 12.0 / 13.6 / 17.7 | 11.1 / 13.5 / 13.6 | 10.0 / 13.3 / 14.5 |
| Food spending per household a week, $ | 17.0 / 16.0 / 17.7 | 12.3 / 11.9 / 12.7 | 14.8 / 15.1 / 15.8 | 12.6 / 11.0 / 12.7 |
| Households short of food, % | 0.33 / 0.36 / 0.53 | 0.07 / 0.11 / 0.11 | 0.19 / 0.21 / 0.15 | 0.03 / 0.05 / 0.05 |
| Private Food shops closed, 104 weeks | 8 / 9 / 9 | 8 / 10 / 9 | 10 / 12 / 8 | 11 / 10 / 10 |
| Median household money, $ | 271 / 173 / 193 | 362 / 158 / 243 | 304 / 171 / 214 | 365 / 171 / 231 |
| All sales a week, $ | 71,986 / 70,272 / 69,740 | 72,470 / 71,292 / 69,946 | 69,124 / 66,622 / 67,969 | 70,807 / 68,121 / 69,270 |
| Treasury, $ thousand | 2,543 / 2,524 / 2,426 | 2,267 / 2,270 / 2,045 | 2,537 / 2,557 / 2,446 | 2,290 / 2,265 / 2,129 |

Notes:

- "At the staff cap" means output within 0.1% of what the staff could make that week. With A the plan uses last week's staff figure, so a shop that is limited by staff can land just under this line. Use "wanting more than staff can make" to compare A with the others.
- Food made and sold cover every Food shop, with the public grocer. Quits are people who left for another job, their own shop, or after unpaid weeks.
- Three seeds show large effects well and small ones badly. I read a result only when the pairs agree.

## Limits

- I did not count the founders' guess at what a new Food shop earns as part of A; they still judge by basic workers.
- B compares an offer with the benefit only for people out of work. People already in a job do not quit when their pay falls below it.
- The sector check is one pair of towns with the same seed, run from a throwaway script. It is a lead, not a measured average.

## Files

- `runs.csv`: every run, in weeks 11-52, 53-104 and 105-208, with more measures than the tables here.
- `offer_response.csv`: the offer table for every arm and seed.
- `identity.csv`: both settings off against main.
- `backend/tools/benchmarks/run_food_capacity_wage_floor.py`: `run`, `status`, `identity` and `report`.
