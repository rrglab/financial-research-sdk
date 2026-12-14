# Financial Research SDK

A source-available, dependency-free toolkit for reproducible financial research.
Collect market observations, preserve their origin and availability, replay
historical decisions, and compare candidate outcomes against transparent
reference baselines. Built by REHT Research Group.

**Version 0.1.0 — research infrastructure, not a trading system.**

## Install

Requires Node.js 22 or later. Install directly from the public GitHub release:

```sh
npm install https://github.com/rrglab/financial-research-sdk/releases/download/v0.1.0/rrglab-financial-research-sdk-0.1.0.tgz
```

Or clone the source and run:

```sh
git clone https://github.com/rrglab/financial-research-sdk.git
cd financial-research-sdk
npm test
npm run demo
```

No runtime dependencies, external account or network connection is needed for
the included synthetic example and test suite.

## What it provides

- Canonical OHLCV data archive and strict CSV adapter.
- SHA-256 archive and result digests, explicit source and rights references.
- Point-in-time snapshots and chronological train/test separation.
- Historical, long/flat/abstain decision replay with costs and slippage.
- Coverage, return, drawdown and cash / always-long reference metrics.
- Read-only MetaTrader MCP discovery, collection and receipt-to-bars mapping.
- A command-line interface and a machine-readable archive schema.

## Research example

```js
import {normalizeArchive, evaluateReplay} from "@rrglab/financial-research-sdk";

const bars = Array.from({length: 4}, (_, i) => ({
  start: new Date(Date.UTC(2025, 0, 1, i)).toISOString(),
  end: new Date(Date.UTC(2025, 0, 1, i + 1)).toISOString(),
  availableAt: new Date(Date.UTC(2025, 0, 1, i + 1)).toISOString(),
  open: 100, high: 102, low: 99, close: 101, volume: 100
}));
const archive = normalizeArchive({
  schema: "financial-bars/v1",
  instrument: "SYNTHETIC",
  provider: "example",
  sourceRef: "synthetic://demo",
  rightsBasis: "generated test data",
  retrievedAt: bars.at(-1).end,
  availability: "declared_point_in_time",
  bars
});

const replay = evaluateReplay(archive, {
  from: bars[0].start,
  asOf: archive.retrievedAt,
  decisionId: "illustrative-baseline-v1",
  decide: ({history}) => history.length >= 2 ? "long" : "abstain",
  costBps: 10,
  slippageBps: 5
});
console.log(replay.metrics);
```

This example is synthetic, not a recommended strategy. The callback receives
only bars available by the decision timestamp. It must not use future data
from a closure or external source. Freeze the strategy and its inputs before
evaluating a held-out interval.

The replay assumes a hypothetical long position opened at the current bar's
open and closed at its close, with proportional costs and slippage charged
on both sides. It does not simulate order books, latency, partial fills,
market impact, leverage, shorting, portfolio covariance or actual liquidity.
The always-long baseline uses the same cost assumptions. Cash is a zero-return
reference. Returns are compounded across bars.

## Data and evidence

The [archive schema](schemas/financial-bars-v1.schema.json) describes the
portable data structure. The runtime additionally validates OHLC consistency,
non-overlapping intervals, unique starts and availability timing.

- `retrieval_only`: every bar becomes available at actual archive retrieval.
  A recently downloaded history cannot be passed off as historical knowledge.
- `declared_point_in_time`: each bar requires a source-supported availability
  timestamp. The SDK validates chronology but does not authenticate the claim.

Use `snapshotAt(archive, asOf)` for the visible data and
`chronologicalSplit(archive, {trainEnd, testStart, asOf})` for separated
training and evaluation data. No observations are silently imputed.

CSV input uses exactly:
```csv
start,end,availableAt,open,high,low,close,volume
2025-01-01T00:00:00Z,2025-01-01T01:00:00Z,2025-01-01T01:00:00Z,100,102,99,101,100
```
Call `fromCsv(csvText, archiveMetadata)`. Only this unquoted canonical
timestamp/numeric format is supported. Provider archives can be mapped first.

## MetaTrader MCP

Use the API token and endpoint from the official MetaTrader MCP settings.
See [configuration](https://www.metatrader5.com/en/terminal/help/mcp_and_ai/configuration)
and [tool capabilities](https://www.metatrader5.com/en/terminal/help/mcp_and_ai/capabilities).

Set the token through your own secret-management mechanism as
`MT5_MCP_TOKEN`. The default endpoint is the official market-data endpoint.
The local terminal endpoint `http://127.0.0.1:22346/mcp` is also supported.
The client does not expose order placement, account management, shell or
arbitrary MCP methods. It filters tool discovery against a narrow allowlist,
rejects redirects, and saves only explicitly requested research observations.
A server-side read-only configuration is recommended as defense in depth.

```sh
npx financial-research mt5-discover tools.json
npx financial-research mt5-collect marketdata_symbol_history receipt.json args.json
npx financial-research map-mt5 receipt.json archive.json mapping.json
npx financial-research snapshot archive.json snapshot.json 2026-12-11T12:00:00Z
```

Use the actual discovered tool schema to construct args.json. The mapping is
explicit and provider-schema dependent. For example, for a **hypothetical**
structured response containing arrays of hourly OHLCV data:

```json
{
  "instrument": "EXAMPLE",
  "provider": "example-provider",
  "providerSymbol": "EXAMPLE",
  "requestSymbolPath": ["symbol"],
  "responsePath": ["structuredContent"],
  "responseEncoding": "object",
  "rowsPath": ["bars"],
  "fields": {
    "start": [0], "open": [1], "high": [2],
    "low": [3], "close": [4], "volume": [5]
  },
  "timestampFormat": "iso",
  "durationSeconds": 3600,
  "rightsBasis": "your actual data access and use rights"
}
```

This illustrates mapping, not a verified live MetaTrader response format.
The protocol implementation is tested against mock JSON and SSE transports.
A credentialed live-provider test is not included. Market-data usage and
redistribution remain subject to the provider's terms.

## Scope and limitations

The SDK does not provide investment advice, profitable strategies, proprietary
models, licensed market datasets, an execution engine, or claims of predictive
advantage. The public license covers the SDK code, not third-party data.
Digests are integrity identifiers, not signatures or proof of source truth.
Research results require independent verification.

## Contributing

Reproducible, source-bound data adapters, more realistic execution simulation,
and independent evaluation instruments are welcome. Include synthetic tests,
document assumptions and limitations, and do not include private data or
credentials.

License: [RSAL 1.0](LICENSE), source-available.

CI template: copy `ci/github-actions.yml` into `.github/workflows/ci.yml`
to enable GitHub Actions with appropriate workflow permissions.

## Licensing (prospective)
[RSAL 1.0](LICENSE): up to two commercial human users free; from the third a commercial license is required. AI agents do not count. Prior MIT grants remain valid. [Paid subscriptions](https://github.com/rrglab/rrglab/blob/main/COMMERCIAL-SUBSCRIPTION-POLICY.txt).
