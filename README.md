# 狼人杀现场语音播报助手

## 自动主持与单设备播放

建房默认使用自动主持（`hosting=auto`）。按选择顺序指定播放座位（`audioSeats`），默认 1 号优先、2 号备用。管理员可关闭页面或进入玩家端，局中禁止管理员查询身份和手动开局。真人法官模式（`manual`）保留手动开局和按座位查看身份，播放座位留空时使用法官设备。

指定玩家点击“启用语音”，确认测试音可听。首局和后续对局都要求满员、全员在线且已准备、至少一个指定播放连接可用。服务端下发开局时间 `startAt`，连续满足条件 5 秒后发牌。条件中断即取消，再次满足时重新计时。

同一时间只有一台手机播放。播放玩家出局后继续主持。掉线或播放报错时按顺序切换备用设备，未完成的任务从头重播。没有可用设备时暂停，其他在线玩家可点击“接管语音”恢复本局。管理员手动暂停仍需管理员恢复。播放手机请保持前台、避免锁屏。

在局域网内运行的狼人杀流程主持系统。服务端负责身份分配、权威状态、倒计时和规则结算；默认由一台玩家手机播放语音，玩家通过手机浏览器查看身份并提交行动。

## 快速开始

环境要求：Node.js 26（见 `.nvmrc`）和 pnpm 12。

```bash
nvm use
pnpm install
pnpm dev
```

启动后访问：

- Web：<http://localhost:5173>
- API：<http://localhost:3000/api/v1>
- 开发环境管理员：`admin / 123456`

法官创建房间后，玩家打开 Web 页面并输入两位数房间号即可加入。生产环境必须更换管理员密码并配置会话密钥，详见[部署与现场检查](./docs/deployment.md)。

## 常用命令

```bash
pnpm dev        # 启动服务端和 Web 开发服务器
pnpm check      # 格式、Lint、类型、单元测试和生产构建
pnpm test:e2e   # 构建并运行 Playwright 多客户端测试
pnpm build      # 构建全部生产产物
```

首次运行 E2E 前安装 Chromium：

```bash
pnpm --filter @lrs/e2e exec playwright install chromium
```

## 项目结构

```text
apps/server       Fastify、Socket.IO 和权威游戏状态机
apps/web          Vue、Pinia、法官端与玩家端页面
packages/protocol 前后端共享协议和类型
packages/game-core 纯游戏规则
tests/e2e         Playwright 多客户端测试
docs              产品、技术和部署文档
```

## 文档导航

- [产品需求](./docs/product-requirements.md)：玩法、流程、权限、语音资产和验收标准。
- [技术设计](./docs/technical-development.md)：架构、状态机、通信协议、安全边界和测试方案。
- [部署与现场检查](./docs/deployment.md)：生产配置、Docker 部署、开局检查和故障恢复。

## 提交前检查

```bash
pnpm check
pnpm test:e2e  # 涉及完整用户流程时运行
```
