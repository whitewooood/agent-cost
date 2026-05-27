# Contributing

Thanks for considering a contribution. Agent Cost Profiler is early, so the most
valuable contributions are concrete fixtures, adapter research, and reproducible
reports.

## Development Setup

```bash
npm install
npm run build
npm test
```

Run the full local gate before opening a pull request:

```bash
npm run check
npm pack --dry-run
```

## Demo Fixture

Use the public fixture before touching real local agent archives:

```bash
node dist/cli.js codex sessions --dir examples/fixtures/codex-archives
node dist/cli.js codex preview --dir examples/fixtures/codex-archives launch-baseline
```

## Contribution Rules

- Keep all telemetry local by default.
- Do not add tests or fixtures that require a real `~/.codex` directory.
- Do not commit private logs, prompts, API keys, local paths, or real archived
  sessions.
- Preserve existing CLI behavior unless the change is explicitly a breaking
  change.
- Update `README.md` and `README.zh-CN.md` together for user-facing workflow
  changes.
- Prefer fixture-based tests for adapter and importer behavior.

## Useful Areas

- New agent adapters and transcript importers.
- Better waste-pattern detection with small, reproducible fixtures.
- Report UX improvements that keep share-safe redaction intact.
- Documentation for real-world agent-cost debugging workflows.
