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
pnpm test:e2e   # Playwright 场景（后续里程碑实现）
```

产品规则、技术方案和开发任务分别见 `product-requirements.md`、`technical-development.md` 和 `task-breakdown.md`。
