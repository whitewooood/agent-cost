# Release Checklist

This checklist is for GitHub-first public releases.

## Current Local Release

- Version: `0.2.0`
- Tag: `v0.2.0`
- Date: `2026-05-28`
- Distribution: GitHub source and release tarball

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
node dist/cli.js run --adapter codex --codex-archive-dir examples/fixtures/codex-archives -- node -e "console.log('codex autolink smoke')"
npm run demo:assets
npm pack --dry-run
```

## GitHub Setup

GitHub repository:

- `https://github.com/whitewooood/agent-cost`

```bash
git push -u origin master
git push origin v0.2.0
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

Then run the local gate again before publishing the GitHub release.

## GitHub Release

Create the release tarball:

```bash
npm pack
```

Attach the generated `whitewoood-agent-cost-0.2.0.tgz` to the GitHub release for
`v0.2.0`.

Release users can install the asset locally:

```bash
npm install -g ./whitewoood-agent-cost-0.2.0.tgz
agent-cost doctor
```

npm registry publication is optional and should not block GitHub-first releases.
If it is revisited later, the scoped package name remains
`@whitewoood/agent-cost` because npm blocks the unscoped `agent-cost` name as
too similar to an existing package named `agentcost`. The installed binary
remains `agent-cost`.

## Release Notes

Use the `0.2.0` section from `CHANGELOG.md` for GitHub release notes.

Short public description:

> Agent Cost Profiler is a local-first CLI that shows where AI coding agents
> spend tokens, context, and tool calls. It can import Codex archived sessions,
> auto-link high-confidence Codex live runs, generate share-safe reports, and
> compare runs before and after workflow changes.
