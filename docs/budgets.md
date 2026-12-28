# Project budgets

Open **Budget → Rates & limits** to set a token limit, a USD comparison limit, or both. Budgets cover the project’s full recorded history. They do not reset monthly. Clear a limit to remove it. The default warning threshold is 80% and automatic launches continue unless you enable pausing.

## How costs are calculated

Projects without saved budget settings start with GPT-6.3 Astra and Claude Opus 5.6. Saved settings retain custom and blank rates. Use the presets marked Default to restore the built-in prices. The estimate sums each token category multiplied by its rate in USD per million tokens, divided by one million. Blank rates exclude that category from the USD total and show an unpriced count. Enter zero for a known zero rate. The token limit still counts every reported token.

Each provider has one editable comparison profile per project. Choosing a preset fills in the fields. Saving recalculates the entire usage history, including other models or reports without model information. Presets are examples, never an inference about the model your runner used.

| API comparison rate | Uncached input | Cache reads | Cache writes | Output |
| --- | ---: | ---: | ---: | ---: |
| [GPT-6.3 Astra](https://developers.openai.com/api/docs/pricing/) (default) | $8 | $0.40 | $10 | $40 |
| [GPT-6.2 Sol](https://developers.openai.com/api/docs/pricing/) | $2 | $0.10 | $2.50 | $10 |
| [Claude Opus 5.6](https://platform.claude.com/docs/en/about-claude/pricing) (default) | $4 | $0.20 | $5 | $20 |
| [Claude Sonnet 5.6](https://platform.claude.com/docs/en/about-claude/pricing) | $2 | $0.10 | $2.50 | $10 |
| [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) | $2.50 | $0.25 | — | $15 |
| [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) | $0.75 | $0.075 | — | $4.50 |
| [Claude Sonnet 4.6](https://platform.claude.com/docs/en/about-claude/pricing) | $3 | $0.30 | $3.75 | $15 |
| [Claude Opus 4.6](https://platform.claude.com/docs/en/about-claude/pricing) | $5 | $0.50 | $6.25 | $25 |

These built-in rates use standard short-context pricing with 30-minute OpenAI and five-minute Claude writes. Prices do not refresh automatically. Check provider pricing before choosing values. This is a comparison estimate. It cannot determine subscription usage, invoices, long-context premiums, tool charges, cache duration, discounts or service tiers.

## What gets counted

- Local wake jobs and connected device turns report recognized CLI counters when available. Codex completed turns report input inclusive of cache reads. The meter subtracts those reads from uncached input. Claude result events supply separate input, cache read, cache creation and output counters. Only the final Claude result is counted for each run.
- Missing, malformed or unsupported reports are skipped. CLI output and session identifiers are never copied into the usage log. Interactive sessions running elsewhere cannot be observed automatically. Check recent entries before reporting missing usage.
- Use **Log usage** for a missing interval or call `budget_record` once with a stable unique ID. Report actual counters only. Keep input, cache reads, cache writes and output mutually exclusive. A matching retry with the same ID is ignored. Conflicting retries are rejected.

```json
{
  "project": "Demo",
  "id": "dev-session-42-turn-1",
  "provider": "codex",
  "agent": "dev",
  "input": 1200,
  "cached": 800,
  "output": 250
}
```

This example counts 2,250 tokens. `budget_status` returns totals, per-agent and provider breakdowns and the 20 latest entries.

## Launch behavior

With pausing enabled, reaching either recorded limit pauses new local wake launches and new device job deliveries. Queued work can start after raising or clearing a limit. Active turns can finish. Parallel turns, missing counters and delayed reports can exceed a limit. External clients, interactive sessions and provider billing are outside these controls.
