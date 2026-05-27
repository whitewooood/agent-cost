# Security Policy

Agent Cost Profiler handles local command output, local paths, and agent
telemetry. Treat generated run directories as sensitive unless you explicitly
created a share-safe report.

## Supported Versions

The project is pre-1.0. Security fixes target the latest commit on the default
branch until releases begin.

## Reporting A Vulnerability

If you find a vulnerability, open a private report through the repository's
security advisory feature once the GitHub repository is public. If that is not
available yet, contact the maintainer privately and avoid posting sensitive
exploit details in a public issue.

## Data Handling Boundaries

- The CLI writes runs under `.agent-cost/`.
- `.agent-cost/` is git-ignored by default.
- `report --share-safe` redacts local cwd, command arguments, output previews,
  file paths, source paths, and evidence strings.
- Codex discovery scans only archived session JSONL files in the selected
  archive directory. It does not inspect Codex auth files or other configuration
  files.
- Do not upload full `.agent-cost/runs/` directories publicly unless you have
  audited them.
