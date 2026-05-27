# Release Checklist

This checklist is for the first public release.

## Current Local Release

- Version: `0.1.0`
- Tag: `v0.1.0`
- Date: `2026-05-27`
- Package name: `@whitewoood/agent-cost`

## Local Gate

Run before every release:

```bash
npm run check
node dist/cli.js codex sessions --dir examples/fixtures/codex-archives
node dist/cli.js codex preview --dir examples/fixtures/codex-archives launch-baseline
node dist/cli.js codex import --dir examples/fixtures/codex-archives launch-baseline
BASELINE_RUN=$(node -e 'console.log(require("./.agent-cost/latest.json").runId)')
node dist/cli.js report --share-safe "$BASELINE_RUN"
node dist/cli.js codex import --dir examples/fixtures/codex-archives launch-improved
IMPROVED_RUN=$(node -e 'console.log(require("./.agent-cost/latest.json").runId)')
node dist/cli.js compare "$BASELINE_RUN" "$IMPROVED_RUN"
npm pack --dry-run
npm publish --dry-run --registry https://registry.npmjs.org/
```

## GitHub Setup

GitHub repository:

- `https://github.com/whitewooood/agent-cost`

```bash
git push -u origin master
git push origin v0.1.0
```

Package metadata should point at:

```json
{
  "repository": {
    "type": "git",
    "url": "git+https://github.com/whitewooood/agent-cost.git"
  },
  "homepage": "https://github.com/whitewooood/agent-cost#readme",
  "bugs": {
    "url": "https://github.com/whitewooood/agent-cost/issues"
  }
}
```

Then run the local gate again before publishing.

## npm Publish

The package name should be checked immediately before publishing:

```bash
npm view @whitewoood/agent-cost name version description --json
```

If it still returns 404, log in and publish:

```bash
npm adduser
npm whoami
npm publish --dry-run --registry https://registry.npmjs.org/
npm publish --access public --registry https://registry.npmjs.org/
```

The package is scoped because npm blocks the unscoped `agent-cost` name as too
similar to an existing package named `agentcost`. The installed binary remains
`agent-cost`.

## Release Notes

Use the `0.1.0` section from `CHANGELOG.md` for GitHub release notes.

Short public description:

> Agent Cost Profiler is a local-first CLI that shows where AI coding agents
> spend tokens, context, and tool calls. It can import Codex archived sessions,
> generate share-safe reports, and compare runs before and after workflow
> changes.
