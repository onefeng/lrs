# 狼人杀现场语音播报助手

局域网内运行的狼人杀流程主持系统。服务端负责权威游戏状态、倒计时和规则结算；法官网页统一播放语音，玩家使用手机网页查看身份并提交行动。

## 开发环境

- Node.js 26.14.0（见 `.nvmrc`）
- pnpm 12.26.0

```bash
nvm use
pnpm install
pnpm dev
```

默认开发地址：

- 玩家/法官网页：`http://localhost:5173`
- 服务端 API：`http://localhost:3000/api/v1`

## 常用命令

```bash
pnpm check      # 格式、Lint、类型、测试和构建
pnpm test       # Vitest 单元与集成测试
pnpm build      # 构建服务端、共享包和网页
pnpm test:e2e   # 构建并运行 Playwright 多客户端场景
```

首次运行 E2E 需要执行 `pnpm --filter @lrs/e2e exec playwright install chromium`。生产部署使用单个 Docker 镜像，构建前必须把 PRD 第 12 节的全部 `.m4a` 文件放入 `apps/web/public/audio/`。详细步骤见 `DEPLOYMENT.md`。

产品规则、技术方案和开发任务分别见 `product-requirements.md`、`technical-development.md` 和 `task-breakdown.md`。
