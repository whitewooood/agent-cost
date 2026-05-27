# Release Checklist

这个清单用于 GitHub-first 公开发布。

## 当前本地 Release

- Version: `0.2.0`
- Tag: `v0.2.0`
- Date: `2026-05-28`
- Distribution: GitHub source and release tarball

## 本地发布门禁

每次发布前都运行：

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

## GitHub 设置

GitHub repository:

- `https://github.com/whitewooood/agent-cost`

```bash
git push -u origin master
git push origin v0.2.0
```

`package.json` metadata 应指向：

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

然后在发布 GitHub release 前重新跑本地发布门禁。

## GitHub Release

生成 release tarball：

```bash
npm pack
```

把生成的 `whitewoood-agent-cost-0.2.0.tgz` 上传到 `v0.2.0` 的 GitHub
release。

用户可以下载后本地安装：

```bash
npm install -g ./whitewoood-agent-cost-0.2.0.tgz
agent-cost doctor
```

npm registry 发布是可选项，不应阻塞 GitHub-first release。如果以后再做 npm，
scoped package name 仍然是 `@whitewoood/agent-cost`，因为 npm 拦截了未
scoped 的 `agent-cost`，认为它和已有包 `agentcost` 过于相似。安装后的
binary 仍然叫 `agent-cost`。

## Release Notes

GitHub release notes 可以直接使用 `CHANGELOG.md` 里的 `0.2.0` 部分。

公开介绍短文：

> Agent Cost Profiler 是一个本地优先 CLI，用来查看 AI 编程代理把 tokens、
> context 和 tool calls 花在了哪里。它可以导入 Codex archived sessions、
> 自动关联高置信度 Codex live runs、生成 share-safe 报告，并对比工作流改动前后的
> runs。
