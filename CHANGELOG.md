# Changelog

All notable changes to Agent Cost Profiler will be documented in this file.

The project follows a practical pre-1.0 changelog style while the CLI surface is
still evolving.

## Unreleased

- No unreleased changes yet.

## 0.1.0 - 2026-05-27

### Added

- Generic `agent-cost run -- <command>` capture with local run directories.
- Local HTML and JSON reports with stdout/stderr timeline, diff summary, waste
  patterns, recommendations, and share-safe redaction.
- `agent-cost compare <baseline-run> <candidate-run>` for before/after run
  deltas.
- Adapter capability reporting with `generic` and experimental `codex` adapters.
- Explicit Codex archived-session import with
  `agent-cost import codex-session <jsonl-path>`.
- Codex report intelligence for imported sessions: token summary, cache ratio,
  context-window usage, last-turn metrics, merged tool calls, and Codex-specific
  waste patterns.
- Codex session discovery workflow:
  `agent-cost codex sessions`, `agent-cost codex preview`, and
  `agent-cost codex import`.
- Synthetic Codex fixtures and demo documentation for public reproduction.

### Notes

- Codex live run-to-archive auto-linking is intentionally not implemented yet.
  Imported Codex session analysis is explicit and local.
