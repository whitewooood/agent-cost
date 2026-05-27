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

## 2. List Demo Codex Sessions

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

## 3. Preview Before Import

```bash
node dist/cli.js codex preview --dir examples/fixtures/codex-archives launch-baseline
```

Preview shows the session id, cwd, token summary, command counts, failed command
count, importability, and top commands.

## 4. Import And Generate Reports

```bash
node dist/cli.js codex import --dir examples/fixtures/codex-archives launch-baseline
BASELINE_RUN=$(node -e 'console.log(require("./.agent-cost/latest.json").runId)')

node dist/cli.js report --share-safe "$BASELINE_RUN"
```

The full report is written under `.agent-cost/runs/<run-id>/report.html`. The
share-safe report redacts local paths, command text, output previews, source
paths, file paths, and evidence strings.

## 5. Compare Baseline And Improved Sessions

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

## 6. Real Local Codex Archives

When you are ready to inspect your own local Codex archive:

```bash
node dist/cli.js codex sessions --limit 10
node dist/cli.js codex preview <session-id>
node dist/cli.js codex import <session-id>
```

By default, discovery scans only `~/.codex/archived_sessions`. It does not read
`~/.codex/auth.json`, Codex logs, or other configuration files.
