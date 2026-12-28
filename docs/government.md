# How a town makes government decisions

A comparison runs two to four copies of a town. Each starts with a seed, household count, horizon and its own rules. For a controlled comparison, use the same opening rules before changing a goal, belief, favored group or provider. A fixed town keeps those rules. A hosted government can pursue an unpopular goal, stick to it during a slump, change tactics or hold steady. It stays in office. There is no built-in score that replaces its objective.

## What a government can see and do

A town finishes week 15 under its opening rules. While that town waits, it cannot spend a second week under the old plan. The next reviews follow weeks 28, 41 and so on. A proposal accepted at week 15 first affects week 16. Another town can advance until the comparison reaches its usual limit on the distance between towns.

The government sees town and group aggregates, price and production evidence, current rules, permitted changes, a one-week funding estimate and up to six recent decisions with their outcomes. Household and company records stay with the simulator. The report identifies units, denominators and whether a measurement is a total, weekly mean or closing balance. Groups overlap. A missing measurement is unknown. A food order can go unfilled while a different store still holds inventory.

A public answer has exactly five fields. For example, this is a deliberate hold.

```json
{
  "changes": {},
  "reason": "The renters I favor have enough groceries for now.",
  "evidence": ["groups.renters.short_of_food"],
  "expected": "I expect more shopkeepers to hire next month.",
  "risk": "Renters may fall behind on rent."
}
```

The government may change multiple rules together. The simulator checks the whole package against the current policy, including explicitly banned instruments, legal values, linked controls, available treasury cash, holds, and shared spending commitments. The forecast is a test of the package at the decision boundary. A shop still needs people to accept its jobs, and a buyer still chooses where to shop. The next period measures what actually happened, including spending. Time order by itself cannot establish a cause.

There are 23 controls. The two additional rules on `income_first` are disabled by `null`. A `food_price_ceiling` limits the price charged per unit, including at a new store and the public grocer. A cheap shop can keep its lower price. A private loss stays with that shop. A `public_grocer` plan contains `weekly_units`, `unit_price` and `weekly_budget`. The amount covers additional payroll support, subject to actual funds and ordinary wage obligations. Production can fall short. Unsold stock is carried forward. When both policies apply, the lower price wins.

## Comparisons on /ws

A same-origin connection over HTTPS and WSS or local loopback advertises `government_protocol: 1` and `government_generation` in `SESSION`. Reverse proxies must preserve the original Host with its port and the trusted connection scheme. A protected comparison uses a fresh connection per town. The browser sends `SETUP` with `government_protocol: 1`, `generation` and the ordinary lean experiment `config` using `income_first` and legacy AI disabled. The optional `government` object contains `profile`, `provider`, `model` and `wait_seconds` (0–600, default 60). Only an AI town sends the separate `credential` field at setup. The server never chooses another provider to cover an error. Only use a trusted EcoSim server, as it uses the key to authenticate to the selected service.

The profile requires `objective`. Optional fields are `beliefs`, `priorities`, `favor`, `patience`, `risk` and `forbidden`. Only a named, versioned profile belongs in a saved type. Do not store the setup envelope. The shared provider credential is kept in memory for this session. A finished comparison is inspectable within the current run, with no resumption archive.

After confirmation, every protected command and reply belongs to its generation. Fixed and hosted towns reject manual policy changes. `STOP` pauses advancement, `START` continues it, `FINISH` seals a partial observation, and `EXTEND` continues the original calendar. A reset or disconnect invalidates the current generation.

| Event | Meaning |
| --- | --- |
| `GOVERNMENT_PERIOD` | Observations for the same completed weeks in each comparison town, including a partial final interval. |
| `GOVERNMENT_STATUS` | Queue, attempt, retry or quota wait. Only dispatched requests count as calls. |
| `GOVERNMENT_REVIEW` | A decision or terminal outcome for that week. The record includes the full report, proposed changes when readable, applied rules, rejections, costs, public reasons and usage when supplied. |
| `GOVERNMENT_FOLLOWUP` | The next observation after a specific review. An extended interval supersedes its partial reading. |
| `GOVERNMENT_HANDOFF` | Browser command to stop waiting for quota this week. That town continues under its last laws for the rest of the run. |

A valid empty package is `held`. An invalid package is rejected as a whole. An ordinary failure permits one retry, with the same evidence. Two failed attempts leave `missed` and another review is due on the regular calendar. Authentication failure is a connection problem. A rate reset beyond the remaining wait or an exhausted allowance ends AI control for that town immediately. Short waits use the remaining time and the same two-attempt limit. For a five-year run, 19 reviews per AI town means up to 38 attempts. Four AI towns schedule 76 reviews, with an upper bound of 152 attempts. Actual charges and limits depend on the account.

Groq's two GPT-OSS choices use a compact explanation of the measurements and the most recent history that fits the request estimate. The review preserves both the complete `report` and, when different, the `request_report` sent with the system instruction. A dispatched correction is recorded separately. The local size estimate leaves room for a 1,536-token completion. It cannot guarantee remaining account quota. See [Groq limits](https://console.groq.com/docs/rate-limits), [OpenRouter limits](https://openrouter.ai/docs/api_reference/limits), [OpenAI limits](https://developers.openai.com/api/docs/guides/rate-limits) and [Anthropic limits](https://platform.claude.com/docs/en/api/rate-limits).

## Using a TLS proxy

The stock Compose site works on loopback. For a remote site, serve the browser and its WebSocket from the same HTTPS origin. Keep the backend private. Forward the original Host including a nonstandard port and the WebSocket upgrade headers. The TLS terminator must overwrite any incoming `X-Forwarded-Proto` with its own scheme.

Here is a Compose override for an existing TLS terminator with the fixed address `172.30.80.2` on the site's private Compose network. The inner nginx container uses `172.30.80.3`. Substitute the actual addresses on a dedicated network. Only the TLS terminator should expose a public port.

```yaml
services:
  frontend:
    ports: !reset []
    networks:
      default:
        ipv4_address: 172.30.80.3
    volumes:
      - ./trusted-proxies:/etc/nginx/ecosim-trusted-proxies:ro
  backend:
    environment:
      FORWARDED_ALLOW_IPS: "172.30.80.3"
networks:
  default:
    ipam:
      config:
        - subnet: 172.30.80.0/24
```

In `trusted-proxies/edge.map`, allow only the directly connected terminator to report HTTPS.

```nginx
"172.30.80.2|https" https;
```

The [nginx map](https://nginx.org/en/docs/http/ngx_http_map_module.html) defaults to the scheme it observed. [Uvicorn](https://uvicorn.dev/settings/) must trust the inner nginx address only. Do not set wildcard trust. Use a Compose version that supports [resetting inherited ports](https://docs.docker.com/reference/compose-file/merge/#reset-value). Check the initial `SESSION` before entering a key. A secure, same-origin client should see the comparison protocol. A cross-origin client and a public HTTP client should not.

## Reproducing an offline comparison

Use Python 3.11 or newer with the backend test dependencies. This benchmark feeds predetermined responses through an in-memory HTTP transport. It checks policy execution and accounting, without measuring a hosted service's economic judgment.

```sh
python -m backend.tools.benchmarks.government_scenarios --arm fixed --households 1000 --weeks 327 --seed 42 --payment-sequence income_first --out fixed-42.json
```

Use seeds 42 and 43 and compare within each seed. The first 15 completed weeks must match. Compare `hold` and `nonbinding` to `fixed` for all weeks, then compare `combined` against the manual `replay`. The other contrasts use `cap` alone, `public` alone and `discount`. The ceiling is 75% of the week-15 median food quote, rounded down to cents. The public plan asks for one unit per household per week, at 80% of the median quote, with at most $1,000 of additional weekly support. For `discount`, the price calculation uses the lower of the public opening quote and the median, so the public shop's price actually falls. These amounts are experimental contrasts, never automatic policy choices.

Check the first effective week, the first 13 weeks and weeks 224–275 and 276–327 separately. Unemployment uses the sum of weekly unemployed households divided by the sum of weekly eligible households. Running a shop counts as work. Sales, cash, employment, food consumption and wellbeing answer different questions. A match here does not establish general equivalence, and two seeds cannot establish the best policy.
