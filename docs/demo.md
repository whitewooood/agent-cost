# Demo Guide

This guide uses only synthetic Codex archived-session fixtures checked into this
repository. It does not read your real `~/.codex` data.

## 1. Build The CLI

```bash
npm install
npm run build
```

You can also use the source entrypoint during development:

```bash
npm run dev -- codex sessions --dir examples/fixtures/codex-archives
```

## 2. Generate Public Demo Assets

To regenerate the README screenshots and public demo reports:

```bash
npm run demo:assets
```

This writes:

- `docs/assets/demo/agent-cost-report.png`
- `docs/assets/demo/agent-cost-report.share.html`
- `docs/assets/demo/agent-cost-report.share.json`
- `docs/assets/demo/agent-cost-compare.png`
- `docs/assets/demo/agent-cost-compare.html`
- `docs/assets/demo/agent-cost-compare.json`
- `docs/assets/demo/terminal.txt`

The script runs the fixture workflow in a temporary directory, copies only
share-safe or sanitized artifacts into `docs/assets/demo/`, and then removes the
temporary `.agent-cost` workspace.

The screenshot step uses `npx playwright`; the first run may download the
Playwright CLI or a browser runtime.

## 3. List Demo Codex Sessions

```bash
node dist/cli.js codex sessions --dir examples/fixtures/codex-archives
```

Expected sessions:

- `launch-baseline`: repeated failing `npm test`, low cache ratio, higher token
  use.
- `launch-improved`: setup command first, passing test, lower token use.

For machine-readable output:

```bash
node dist/cli.js codex sessions --dir examples/fixtures/codex-archives --json
```

## 4. Preview Before Import

```bash
node dist/cli.js codex preview --dir examples/fixtures/codex-archives launch-baseline
```

Preview shows the session id, cwd, token summary, command counts, failed command
count, importability, and top commands.

## 5. Import And Generate Reports

```bash
node dist/cli.js codex import --dir examples/fixtures/codex-archives launch-baseline
BASELINE_RUN=$(node -e 'console.log(require("./.agent-cost/latest.json").runId)')

node dist/cli.js report --share-safe "$BASELINE_RUN"
```

The full report is written under `.agent-cost/runs/<run-id>/report.html`. The
share-safe report redacts local paths, command text, output previews, source
paths, file paths, and evidence strings.

## 6. Compare Baseline And Improved Sessions

```bash
node dist/cli.js codex import --dir examples/fixtures/codex-archives launch-improved
IMPROVED_RUN=$(node -e 'console.log(require("./.agent-cost/latest.json").runId)')

node dist/cli.js compare "$BASELINE_RUN" "$IMPROVED_RUN"
```

The comparison report is written under `.agent-cost/compares/<compare-id>/` and
shows deltas for:

- total model tokens
- input and cached input tokens
- cache ratio
- failed tool calls
- command count
- generic output and waste-pattern metrics

## 7. Real Local Codex Archives

When you are ready to inspect your own local Codex archive:

```bash
node dist/cli.js run --adapter codex -- codex "fix the failing test"
node dist/cli.js report --share-safe

node dist/cli.js codex sessions --limit 10
node dist/cli.js codex preview <session-id>
node dist/cli.js codex import <session-id>
```

The `codex` adapter attempts to auto-link a high-confidence archived session
after the wrapped Codex process exits. If the match is missing, weak, or
ambiguous, the report records a warning and the manual `codex sessions` /
`codex preview` / `codex import` path remains available.

By default, discovery and auto-linking scan only `~/.codex/archived_sessions`.
They do not read `~/.codex/auth.json`, Codex logs, or other configuration files.
