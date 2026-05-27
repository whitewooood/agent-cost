# 安全策略

Agent Cost Profiler 会处理本地命令输出、本机路径和 agent telemetry。除非你明确生成了 share-safe 报告，否则应把生成的 run 目录视为敏感数据。

## 支持版本

项目目前还在 1.0 之前。正式 release 开始前，安全修复会面向默认分支最新提交。

## 报告漏洞

如果你发现漏洞，等 GitHub 仓库公开后请优先使用 repository security advisory 私密报告。如果暂时不可用，请私下联系维护者，不要在公开 issue 里发布敏感利用细节。

## 数据处理边界

- CLI 会把 runs 写入 `.agent-cost/`。
- `.agent-cost/` 默认被 git ignore。
- `report --share-safe` 会隐藏本机 cwd、命令参数、输出预览、文件路径、source path 和证据文本。
- Codex discovery 只扫描所选 archive 目录下的 archived session JSONL 文件，不会读取 Codex auth 文件或其他配置文件。
- 除非已经人工审计，否则不要公开上传完整 `.agent-cost/runs/` 目录。
