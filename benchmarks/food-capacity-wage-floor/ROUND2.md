# Round 2: staff quality scaled to today, and shops that remember a refusal

This follows [round 1](README.md). Everything is still off by default, and nothing here is a change to ship.

| Arm | Make it the default? | Why |
|---|---|---|
| **A2**, staff quality counts, scaled to today's staff | **Yes** | Infrastructure shows up in Food, and without it a shop makes about what it makes today. |
| **B2**, the benefit is the worker's choice, and shops remember a refusal | **No** | The minimum wage starts to matter, but at the low one about 15 jobs a week stay open at pay people refuse. |
| **A2B2**, both | **No** | It keeps what A2 fixes and brings back the problem in B2. |

- **A2, `firms.food_staff_raise_capacity` with `firms.food_staff_usual_output` at 1.67.** Skill, experience, wellbeing and infrastructure raise what Food staff can make, measured against the usual staff on main. 1.67 is the staff average on main without infrastructure, over weeks 11 to 208, both minimum wages and three seeds.
- **B2, `households.benefit_decides_job_offers` with `firms.shops_remember_refusals`.** The minimum wage is the only legal floor and people weigh an offer against the benefit. A shop that was refused, or has just hired, should not cut its offer that week. Public employers and the landlord can raise theirs after a refusal. All of it starts after warm-up.
- **`-nogain`.** The infrastructure money is spent as usual but makes nobody faster. It separates the spending from the productivity.

Setup: `income_first`, 1,000 households, 208 weeks. Numbers are averages of weeks 105 to 208 unless they say otherwise. I measured this on main at `c945863e`. With every setting off, all state digests match that commit on all three payment sequences (`round2-identity.csv`). Money drift stayed below $0.00001 in every run.

44 of the 66 planned runs are finished: main and the `-nogain` arms on seeds 42 to 44, the other arms on seed 42 and most of seed 43. I stopped there because they already answer the three questions. So A2, B2 and A2B2 rest on two seeds, not three.

## Two corrections

**Round 1, B and AB at the low minimum wage are not reliable.** My setting also applied during the 10-week warm-up. Public shops have to hire half the town then, and at $25 nobody took the jobs. Unemployment reached about 92%, no Food was sold from about week 6, and almost everyone was short of food until about week 15. Health took years to recover. That was a flaw in my setting, not an effect of the benefit rule. B2 starts after warm-up, and the health loss is gone: 0.689 and 0.683, against 0.678 and 0.669 on main.

**B2 does not remember a refusal in every week.** A shop plans this week's openings before it sets pay, and my check compares last week's hires with those new openings. A shop with no openings this week therefore forgets last week's refusal. 1,179 of the 1,244 cuts that followed a refusal came in such a week (low minimum wage, from week 53). I replayed the recorded openings and asks with the check corrected. The replay as built matches 93% to 97% of the recorded offers one week ahead. The correction lifts offers in weeks with open jobs by only $0.12 to $0.27, to about $29.50, while people ask for about $35. The corrected shop holds its offer for the one week it is not hiring, then cuts it just before it opens jobs again. This is an estimate, because openings would react too, but it leaves no reason to expect a different verdict.

## Infrastructure

High infrastructure is $2,000 a week. Averages in bold, then each pair: seeds 42, 43, 44 at the low minimum wage, then at the neutral one, where the runs exist.

| Compared | Food made | Food price, $ | Unemployment, points | All sales a week, $ |
|---|---|---|---|---|
| main: infrastructure | **+14** (+48, +40, +134, -225, +108, -21) | **-0.02** (+0.07, +0.07, -0.17, -0.04, -0.03, -0.02) | **-2.9** (-2.9, -2.9, -3.6, -1.6, -3.6, -3.0) | **+1,987** (+1,914, +3,465, +1,747, +1,090, +2,215, +1,492) |
| main: only the spending | **+24** (+21, -63, +87, -154, +43, +208) | **-0.07** (-0.16, +0.01, -0.08, -0.07, -0.05, -0.08) | **-2.1** (-0.2, -1.2, -3.0, -0.9, -5.6, -1.9) | **+2,329** (+1,359, +3,520, +2,024, +1,460, +3,246, +2,363) |
| main: only the productivity gain | **-10** (+27, +104, +47, -70, +65, -229) | **+0.05** (+0.24, +0.06, -0.09, +0.03, +0.02, +0.06) | **-0.8** (-2.8, -1.6, -0.6, -0.7, +2.0, -1.1) | **-342** (+555, -55, -277, -370, -1,031, -871) |
| A2: infrastructure | **+350** (+289, +427, +335) | **-0.54** (-0.54, -0.59, -0.49) | **-4.4** (-6.4, -6.0, -0.8) | **+2,545** (+2,064, +3,759, +1,811) |
| A2: only the spending | **+5** (+79, +69, -137, +7) | **+0.04** (+0.02, +0.10, -0.07, +0.13) | **-3.3** (-6.3, -5.6, +0.1, -1.3) | **+1,635** (+1,955, +1,976, +1,546, +1,062) |
| A2: only the productivity gain | **+347** (+211, +358, +471) | **-0.55** (-0.55, -0.69, -0.42) | **-0.4** (-0.1, -0.3, -0.8) | **+719** (+109, +1,782, +265) |
| A2B2: infrastructure | **+341** (+363, +320) | **-0.49** (-0.42, -0.57) | **-1.4** (-1.4, -1.4) | **+1,908** (+1,848, +1,968) |

- **On main, Food hides it.** Food made moves by less than 1% and the pairs disagree.
- **With A2 it shows.** Food made rises about 9% and the price falls about 12%, in all three pairs. With the spending but no productivity gain, Food shows no clear change. So the effect comes from the gain, as it should.
- **Why unemployment falls on main.** It is mostly the spending. Without any productivity gain, unemployment still falls in six of six pairs, by 2.1 of the 2.9 points. The $2,000 goes back to households as income, they spend it, Services sells more and hires more. It shows only after week 105, while the town is still recovering. The gain alone moves unemployment both ways and averages zero in weeks 157 to 208. The treasury ends up about $200,000 lower, which is what pays for it.
- **The cost of A2.** With A2, infrastructure first raises unemployment, by 2.2 points in weeks 11 to 52 and 1.2 points in weeks 53 to 104, in three of three pairs. The likely reason is that a shop needs fewer people for the same food. Later it falls.

## Minimum wage

Neutral ($36) against low ($25). Averages in bold, then each pair: seeds 42, 43, 44 without infrastructure, then with it, where the runs exist.

| Arm | Food offer, $ | Food made | Food price, $ | Private Food staff | Unfilled Food jobs |
|---|---|---|---|---|---|
| main | **-0.0** (+0.0, +0.0, +0.0, -0.0, +0.0, +0.0) | **+30** (+246, -17, +41, -27, +50, -114) | **+0.02** (+0.03, +0.11, -0.03, -0.08, +0.00, +0.12) | **+1** (+13, +2, +1, -3, -1, -7) | **+0.2** (-0.0, +0.6, +0.1, -0.0, -0.1, +0.5) |
| A2 | **+0.0** (+0.0, +0.0, +0.0) | **+83** (+73, +58, +118) | **-0.04** (-0.08, -0.03, -0.03) | **+2** (-0, +1, +5) | **+0.2** (+0.1, +0.2, +0.2) |
| B2 | **+10.4** (+10.6, +10.8, +9.8) | **-318** (-320, -347, -286) | **+0.31** (+0.31, +0.24, +0.38) | **-36** (-48, -30, -29) | **-13.7** (-13.8, -12.8, -14.4) |
| A2B2 | **+10.7** (+10.6, +10.9, +10.7) | **-258** (-334, -61, -378) | **+0.35** (+0.49, +0.23, +0.34) | **-23** (-22, -25, -23) | **-16.8** (-17.0, -15.0, -18.3) |

On main and A2 the minimum wage moves no Food offer, because the $45 floor is above both. With B2 it moves offers, food, price and staff in all pairs. I trust the direction. The size depends on a pay rule I would not keep.

## What each arm fixes and breaks

**A2**
- Fixes: infrastructure reaches Food output and prices. The big shift in round 1 is gone. Without infrastructure, Food made is about 3% above main, and staff and shop numbers are about the same.
- Breaks: the early rise in unemployment above. Without infrastructure, median household money is lower in three of four pairs, by $16 on average. Unemployment without infrastructure goes up in two pairs and down in two, so I draw nothing from it.

**B2**
- Fixes: the legal floor is the minimum wage and nothing else. The landlord keeps 52 staff by offering about $34, where round 1 left it short. Unemployment is lower in six of seven pairs, by 3.4 points on average. Fewer people are short of food, and health is slightly better in all seven.
- Breaks: average Food pay falls by about $12. Total sales fall in all seven pairs, by about $3,700 a week. At the low minimum wage about 15 of 16 Food openings stay unfilled every week, against fewer than one on main.

**A2B2** has both lists. Infrastructure still shows in Food, and about 16 to 19 openings a week stay unfilled at the low minimum wage.

## Do the choices explain it?

- **Households: yes.** Someone out of work asks for about $35 in base pay, which beats the $30 benefit after tax by their own margin. They turn down $25 to $30. That is sensible.
- **Shops, A2: yes.** Better staff make more, so the shop sells more at a lower price and hires fewer people.
- **Shops, B2: no.** A shop goes halfway to the ask, is refused again, stops hiring, cuts its offer, then opens jobs again at the old pay. It learns nothing. It cuts in weeks when it was not hiring, and those weeks say nothing about pay. In about a fifth to two fifths of the raises the shop also could not afford the full ask, and no better memory solves that. Such a shop should not open the job at all.
- **Government: yes for infrastructure, partly for jobs.** The spending reaches households, and public employers now raise pay when refused. Public employers still leave one to two jobs open a week at the low minimum wage.
- **Bank: I cannot say.** I did not record lending. Closures are about the same in every arm.

## What I would do next

1. Make A2 the default, in its own change, with the 1.67 explained where it is set.
2. Keep main's wage floor for now. A better rule would let a shop cut its offer only after a job was filled, or stayed open without anyone refusing the pay, and would not open a job the shop cannot pay for. In the same replay, the first half alone lifts offers to about $32 to $33. That is a new rule, so it needs its own test.

**What would prove me wrong.** On A2: another seed where infrastructure does not raise Food made, or where Food without infrastructure moves well away from main. On B2: a run with the memory corrected where most open jobs fill at the low minimum wage.

## Results by seed

Seeds 42 / 43 / 44. A dash is a run I did not do.

### Infrastructure none, minimum wage low

| Measure | main | A2 | B2 | A2B2 |
|---|---|---|---|---|
| Food made a week | 3,631 / 3,533 / 3,586 | 3,828 / 3,587 / - | 4,250 / 4,284 / - | 4,438 / 4,040 / - |
| Food price, $ | 4.41 / 4.28 / 4.81 | 4.32 / 4.33 / - | 3.49 / 3.55 / - | 3.37 / 3.61 / - |
| Shops wanting more than staff can make, % | 66 / 60 / 63 | 63 / 63 / - | 71 / 69 / - | 76 / 63 / - |
| Private Food staff | 193 / 191 / 211 | 204 / 199 / - | 270 / 264 / - | 258 / 259 / - |
| Private Food shops | 15.7 / 16.8 / 15.6 | 17.9 / 16.7 / - | 16.6 / 16.0 / - | 15.8 / 16.0 / - |
| Typical Food offer, $ | 45.00 / 45.00 / 45.00 | 45.00 / 45.00 / - | 25.43 / 25.20 / - | 25.40 / 25.08 / - |
| Average Food pay, $ | 54.5 / 54.8 / 53.7 | 55.6 / 55.7 / - | 40.2 / 39.7 / - | 40.2 / 40.2 / - |
| Food offers on the minimum wage, % | 0 / 0 / 0 | 0 / 0 / - | 69 / 64 / - | 66 / 71 / - |
| Food openings a week | 2.4 / 2.4 / 3.2 | 2.3 / 2.1 / - | 15.9 / 15.4 / - | 18.4 / 16.5 / - |
| Food openings left unfilled | 0.4 / 0.6 / 0.6 | 0.3 / 0.4 / - | 15.3 / 13.9 / - | 17.6 / 15.8 / - |
| Food hires a week | 3.8 / 3.3 / 4.0 | 3.8 / 3.2 / - | 0.5 / 1.5 / - | 0.8 / 0.8 / - |
| Public openings left unfilled | 0.0 / 0.2 / 0.0 | 0.1 / 0.0 / - | 1.7 / 1.4 / - | 1.3 / 2.3 / - |
| Landlord staff | 52 / 51 / 52 | 51 / 52 / - | 52 / 52 / - | 52 / 52 / - |
| Landlord offer, $ | 30.0 / 30.0 / 30.0 | 30.0 / 30.0 / - | 34.3 / 34.3 / - | 34.2 / 34.0 / - |
| Rent, $ | 12.0 / 12.8 / 12.1 | 12.9 / 12.8 / - | 11.7 / 11.7 / - | 11.7 / 11.7 / - |
| Services staff | 556 / 516 / 484 | 491 / 477 / - | 519 / 502 / - | 517 / 505 / - |
| Unemployment, % | 13.5 / 18.0 / 18.9 | 19.4 / 21.3 / - | 10.0 / 12.4 / - | 11.4 / 12.9 / - |
| Short of food, % | 1.06 / 1.20 / 1.30 | 1.42 / 1.23 / - | 0.33 / 0.80 / - | 0.34 / 0.66 / - |
| Health, 0 to 1 | 0.678 / 0.669 / 0.676 | 0.678 / 0.669 / - | 0.689 / 0.683 / - | 0.690 / 0.681 / - |
| Happiness, 0 to 1 | 0.513 / 0.395 / 0.436 | 0.486 / 0.388 / - | 0.538 / 0.414 / - | 0.537 / 0.428 / - |
| Median household money, $ | 290 / 159 / 193 | 254 / 145 / - | 299 / 158 / - | 294 / 170 / - |
| All sales a week, $ | 68,314 / 66,411 / 66,753 | 68,131 / 64,911 / - | 64,111 / 62,654 / - | 64,645 / 62,552 / - |
| Private Food closures | 11 / 9 / 8 | 10 / 11 / - | 13 / 8 / - | 11 / 13 / - |
| Treasury, $ thousand | 2,762 / 2,721 / 2,626 | 2,699 / 2,738 / - | 2,824 / 2,886 / - | 2,830 / 2,851 / - |

### Infrastructure none, minimum wage neutral

| Measure | main | A2 | B2 | A2B2 |
|---|---|---|---|---|
| Food made a week | 3,877 / 3,516 / 3,627 | 3,900 / 3,645 / - | 3,930 / 3,937 / - | 4,103 / 3,979 / - |
| Food price, $ | 4.45 / 4.39 / 4.78 | 4.24 / 4.30 / - | 3.80 / 3.79 / - | 3.86 / 3.84 / - |
| Shops wanting more than staff can make, % | 64 / 65 / 61 | 70 / 67 / - | 65 / 59 / - | 71 / 65 / - |
| Private Food staff | 206 / 193 / 212 | 204 / 200 / - | 222 / 233 / - | 236 / 234 / - |
| Private Food shops | 15.5 / 16.4 / 16.8 | 16.3 / 16.4 / - | 17.8 / 17.6 / - | 18.1 / 16.1 / - |
| Typical Food offer, $ | 45.00 / 45.00 / 45.00 | 45.00 / 45.00 / - | 36.02 / 36.00 / - | 36.00 / 36.01 / - |
| Average Food pay, $ | 54.0 / 54.7 / 53.7 | 55.4 / 55.6 / - | 44.5 / 45.1 / - | 45.6 / 45.3 / - |
| Food offers on the minimum wage, % | 0 / 0 / 0 | 0 / 0 / - | 95 / 100 / - | 99 / 97 / - |
| Food openings a week | 2.6 / 3.3 / 2.9 | 2.5 / 2.5 / - | 3.6 / 3.1 / - | 3.1 / 2.6 / - |
| Food openings left unfilled | 0.4 / 1.2 / 0.7 | 0.4 / 0.6 / - | 1.6 / 1.1 / - | 0.6 / 0.7 / - |
| Food hires a week | 3.4 / 2.7 / 3.0 | 3.3 / 2.6 / - | 2.1 / 2.0 / - | 2.5 / 2.0 / - |
| Public openings left unfilled | 0.2 / 0.0 / 0.0 | 0.0 / 0.0 / - | 0.1 / 0.0 / - | 0.0 / 0.0 / - |
| Landlord staff | 52 / 52 / 52 | 52 / 52 / - | 52 / 52 / - | 52 / 52 / - |
| Landlord offer, $ | 36.0 / 36.0 / 36.0 | 36.0 / 36.0 / - | 36.8 / 36.9 / - | 36.3 / 36.9 / - |
| Rent, $ | 13.3 / 13.6 / 13.2 | 13.1 / 13.5 / - | 12.5 / 12.8 / - | 12.7 / 12.8 / - |
| Services staff | 538 / 504 / 472 | 546 / 523 / - | 555 / 519 / - | 514 / 525 / - |
| Unemployment, % | 13.9 / 19.3 / 20.3 | 13.5 / 16.8 / - | 10.5 / 13.9 / - | 13.4 / 13.1 / - |
| Short of food, % | 0.32 / 0.79 / 0.38 | 0.25 / 0.49 / - | 0.25 / 0.18 / - | 0.17 / 0.23 / - |
| Health, 0 to 1 | 0.681 / 0.670 / 0.674 | 0.680 / 0.670 / - | 0.684 / 0.678 / - | 0.685 / 0.677 / - |
| Happiness, 0 to 1 | 0.517 / 0.383 / 0.441 | 0.499 / 0.398 / - | 0.519 / 0.395 / - | 0.512 / 0.404 / - |
| Median household money, $ | 273 / 149 / 191 | 257 / 150 / - | 270 / 152 / - | 260 / 154 / - |
| All sales a week, $ | 70,486 / 68,122 / 67,682 | 70,123 / 69,262 / - | 67,699 / 65,550 / - | 67,545 / 67,040 / - |
| Private Food closures | 10 / 8 / 10 | 8 / 11 / - | 7 / 11 / - | 8 / 8 / - |
| Treasury, $ thousand | 2,751 / 2,784 / 2,600 | 2,802 / 2,800 / - | 2,881 / 2,877 / - | 2,837 / 2,870 / - |

### Infrastructure high, minimum wage low

| Measure | main | A2 | B2 | A2B2 |
|---|---|---|---|---|
| Food made a week | 3,679 / 3,574 / 3,720 | 4,117 / 4,014 / - | 4,290 / 4,030 / - | 4,801 / - / - |
| Food price, $ | 4.49 / 4.35 / 4.64 | 3.79 / 3.74 / - | 3.49 / 3.55 / - | 2.95 / - / - |
| Shops wanting more than staff can make, % | 63 / 57 / 63 | 64 / 65 / - | 68 / 73 / - | 71 / - / - |
| Private Food staff | 199 / 197 / 216 | 190 / 191 / - | 259 / 254 / - | 243 / - / - |
| Private Food shops | 16.1 / 17.4 / 17.5 | 15.5 / 16.1 / - | 17.5 / 14.9 / - | 16.3 / - / - |
| Typical Food offer, $ | 45.01 / 45.00 / 45.00 | 45.00 / 45.00 / - | 26.21 / 25.26 / - | 25.28 / - / - |
| Average Food pay, $ | 54.8 / 54.6 / 53.5 | 55.4 / 55.4 / - | 40.0 / 40.5 / - | 40.4 / - / - |
| Food offers on the minimum wage, % | 0 / 0 / 0 | 0 / 0 / - | 59 / 63 / - | 65 / - / - |
| Food openings a week | 2.3 / 2.5 / 2.4 | 2.3 / 2.1 / - | 16.0 / 17.0 / - | 19.6 / - / - |
| Food openings left unfilled | 0.3 / 0.8 / 0.2 | 0.2 / 0.4 / - | 15.3 / 16.2 / - | 18.8 / - / - |
| Food hires a week | 3.9 / 3.1 / 3.6 | 3.6 / 3.2 / - | 0.7 / 0.8 / - | 0.8 / - / - |
| Public openings left unfilled | 4.8 / 0.1 / 0.7 | 0.2 / 0.6 / - | 1.6 / 2.1 / - | 1.2 / - / - |
| Landlord staff | 48 / 51 / 51 | 51 / 51 / - | 52 / 52 / - | 52 / - / - |
| Landlord offer, $ | 30.0 / 30.0 / 30.0 | 30.0 / 30.0 / - | 34.1 / 34.6 / - | 34.4 / - / - |
| Rent, $ | 12.1 / 13.2 / 12.2 | 12.1 / 13.0 / - | 11.7 / 11.8 / - | 11.7 / - / - |
| Services staff | 581 / 540 / 512 | 567 / 542 / - | 523 / 520 / - | 546 / - / - |
| Unemployment, % | 10.6 / 15.1 / 15.3 | 13.0 / 15.3 / - | 10.7 / 11.8 / - | 10.1 / - / - |
| Short of food, % | 0.96 / 1.27 / 1.04 | 0.68 / 0.87 / - | 0.30 / 0.64 / - | 0.28 / - / - |
| Health, 0 to 1 | 0.680 / 0.670 / 0.677 | 0.686 / 0.679 / - | 0.691 / 0.682 / - | 0.696 / - / - |
| Happiness, 0 to 1 | 0.529 / 0.394 / 0.453 | 0.516 / 0.402 / - | 0.540 / 0.417 / - | 0.545 / - / - |
| Median household money, $ | 302 / 152 / 203 | 296 / 155 / - | 315 / 164 / - | 337 / - / - |
| All sales a week, $ | 70,228 / 69,876 / 68,500 | 70,195 / 68,670 / - | 66,063 / 64,311 / - | 66,493 / - / - |
| Private Food closures | 8 / 9 / 8 | 12 / 9 / - | 11 / 11 / - | 10 / - / - |
| Treasury, $ thousand | 2,556 / 2,516 / 2,433 | 2,462 / 2,499 / - | 2,590 / 2,637 / - | 2,521 / - / - |

### Infrastructure high, minimum wage neutral

| Measure | main | A2 | B2 | A2B2 |
|---|---|---|---|---|
| Food made a week | 3,652 / 3,624 / 3,606 | 4,235 / - / - | 4,005 / - / - | 4,423 / - / - |
| Food price, $ | 4.40 / 4.36 / 4.76 | 3.76 / - / - | 3.87 / - / - | 3.29 / - / - |
| Shops wanting more than staff can make, % | 67 / 63 / 60 | 63 / - / - | 63 / - / - | 65 / - / - |
| Private Food staff | 196 / 196 / 210 | 195 / - / - | 230 / - / - | 220 / - / - |
| Private Food shops | 16.1 / 16.2 / 16.2 | 15.8 / - / - | 16.7 / - / - | 16.5 / - / - |
| Typical Food offer, $ | 45.00 / 45.00 / 45.00 | 45.00 / - / - | 36.00 / - / - | 36.00 / - / - |
| Average Food pay, $ | 54.2 / 54.6 / 53.6 | 55.4 / - / - | 44.5 / - / - | 45.6 / - / - |
| Food offers on the minimum wage, % | 0 / 0 / 0 | 0 / - / - | 98 / - / - | 100 / - / - |
| Food openings a week | 2.4 / 2.5 / 2.6 | 2.1 / - / - | 3.3 / - / - | 2.5 / - / - |
| Food openings left unfilled | 0.3 / 0.6 / 0.8 | 0.4 / - / - | 0.9 / - / - | 0.5 / - / - |
| Food hires a week | 3.4 / 2.8 / 2.9 | 3.0 / - / - | 2.5 / - / - | 2.0 / - / - |
| Public openings left unfilled | 0.0 / 0.1 / 0.0 | 0.0 / - / - | 0.0 / - / - | 0.0 / - / - |
| Landlord staff | 52 / 52 / 52 | 52 / - / - | 52 / - / - | 52 / - / - |
| Landlord offer, $ | 36.0 / 36.0 / 36.0 | 36.0 / - / - | 36.2 / - / - | 36.1 / - / - |
| Rent, $ | 12.9 / 13.5 / 13.1 | 13.1 / - / - | 12.5 / - / - | 12.7 / - / - |
| Services staff | 562 / 535 / 504 | 564 / - / - | 552 / - / - | 547 / - / - |
| Unemployment, % | 12.3 / 15.7 / 17.3 | 12.7 / - / - | 9.9 / - / - | 12.0 / - / - |
| Short of food, % | 0.32 / 0.38 / 0.47 | 0.14 / - / - | 0.17 / - / - | 0.16 / - / - |
| Health, 0 to 1 | 0.678 / 0.672 / 0.676 | 0.688 / - / - | 0.685 / - / - | 0.692 / - / - |
| Happiness, 0 to 1 | 0.522 / 0.400 / 0.443 | 0.513 / - / - | 0.536 / - / - | 0.524 / - / - |
| Median household money, $ | 291 / 156 / 197 | 276 / - / - | 284 / - / - | 291 / - / - |
| All sales a week, $ | 71,576 / 70,337 / 69,175 | 71,935 / - / - | 68,829 / - / - | 69,513 / - / - |
| Private Food closures | 10 / 10 / 9 | 10 / - / - | 8 / - / - | 12 / - / - |
| Treasury, $ thousand | 2,518 / 2,543 / 2,407 | 2,490 / - / - | 2,632 / - / - | 2,541 / - / - |

## Files

- `round2-runs.csv`: every run and window, with the `-nogain` arms and more measures.
- `round2-offer_response.csv`: what offers do after jobs fill, or do not.
- `round2-identity.csv`: every setting off against main.
- `backend/tools/benchmarks/run_food_capacity_wage_floor.py`: `run`, `status`, `divisor`, `identity` and `report`. The replay came from a throwaway script.
