# Release Checklist

这个清单用于第一次公开发布。

## 当前本地 Release

- Version: `0.1.0`
- Tag: `v0.1.0`
- Date: `2026-05-27`
- Package name: `@whitewoood/agent-cost`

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
npm pack --dry-run
npm publish --dry-run --registry https://registry.npmjs.org/
```

## GitHub 设置

GitHub repository:

- `https://github.com/whitewooood/agent-cost`

```bash
git push -u origin master
git push origin v0.1.0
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

然后在发布前重新跑本地发布门禁。

## npm 发布

发布前需要重新检查包名：

```bash
npm view @whitewoood/agent-cost name version description --json
```

如果仍然返回 404，登录并发布：

```bash
npm adduser
npm whoami
npm publish --dry-run --registry https://registry.npmjs.org/
npm publish --access public --registry https://registry.npmjs.org/
```

使用 scoped package 是因为 npm 拦截了未 scoped 的 `agent-cost`，认为它和已有包
`agentcost` 过于相似。安装后的 binary 仍然叫 `agent-cost`。

## Release Notes

GitHub release notes 可以直接使用 `CHANGELOG.md` 里的 `0.1.0` 部分。

公开介绍短文：

> Agent Cost Profiler 是一个本地优先 CLI，用来查看 AI 编程代理把 tokens、
> context 和 tool calls 花在了哪里。它可以导入 Codex archived sessions、
> 生成 share-safe 报告，并对比工作流改动前后的 runs。
