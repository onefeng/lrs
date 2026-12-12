# 狼人杀现场语音播报助手——技术开发文档

## 1. 文档信息

- 对应需求文档：[产品需求](./product-requirements.md)
- 产品形态：局域网服务端 + 网页法官端 + 手机网页玩家端
- 技术路线：TypeScript 全栈
- 目标版本：MVP
- 部署方式：单个 Docker 镜像，离线局域网运行
- 文档目标：约束系统架构、状态机、通信协议、安全边界、测试方案和交付方式

## 2. 技术目标

本系统的技术实现需要优先保证：

1. 服务端是游戏状态、倒计时、行动结算和胜负判断的唯一权威来源。
2. 玩家只能获得与自己身份和当前阶段相关的信息，不能通过接口或实时事件读取完整游戏状态。
3. 所有游戏语音只在法官端播放，并且播放结果与服务端流程严格同步。
4. 玩家或法官刷新、短暂断线和重复提交不会导致重复行动、重复结算或重复播放。
5. 游戏流程使用显式状态机实现，不以分散的布尔值和临时定时器拼接流程。
6. 游戏规则核心尽量写成无副作用的纯函数，并通过自动化测试覆盖复杂边界。
7. 单个 Docker 镜像包含网页静态资源、API、实时通信服务和音频资源，不依赖互联网。

## 3. 技术选型

### 3.1 核心技术栈

| 层级 | 技术 | 用途 |
| --- | --- | --- |
| 编程语言 | TypeScript（严格模式） | 前端、服务端和共享协议统一类型 |
| 运行时 | 当前维护中的 Node.js LTS | 服务端运行环境 |
| 包管理与工作区 | pnpm workspace | Monorepo 依赖和脚本管理 |
| 玩家端 / 法官端 | Vue 3 + Vite | 构建响应式网页应用 |
| 前端状态管理 | Pinia | 保存连接、会话和界面状态 |
| 服务端框架 | Fastify | HTTP API、静态文件和服务端插件组织 |
| 实时通信 | Socket.IO | 状态推送、操作提交、确认和重连 |
| 数据校验 | Zod | HTTP、Socket 事件、环境变量运行时校验 |
| 日志 | Pino | 结构化日志及敏感字段脱敏 |
| 密码哈希 | Argon2id | 校验固定管理员密码 |
| 单元与集成测试 | Vitest | 游戏规则、状态机、接口和组件测试 |
| 浏览器端到端测试 | Playwright | 多玩家、断线、语音及完整对局测试 |
| 代码质量 | ESLint + Prettier | 静态检查和统一格式 |
| 容器 | Docker | 单镜像离线部署 |

### 3.2 版本管理原则

- 不在本文档中写死依赖的补丁版本。
- 初始化项目时选用相互兼容的稳定版本，并提交 `pnpm-lock.yaml`。
- Docker 基础镜像锁定到明确的 Node.js LTS 补丁版本和镜像摘要。
- 升级状态机、实时通信、校验库或 Node.js 大版本时，必须执行完整自动化测试。

### 3.3 MVP 不引入的组件

- PostgreSQL、MySQL、Redis 等外部数据服务。
- 微服务、消息队列或分布式锁。
- SSR 或 Nuxt 服务端渲染。
- 原生 Android、iOS 或 Electron 客户端。
- 公网账号体系、OAuth 或第三方登录。

PRD 已明确服务端重启后不恢复未结束游戏，因此 MVP 游戏状态保存在服务端内存中即可。

## 4. 总体架构

```text
┌──────────────────────┐
│ Judge Web            │
│ Vue + Audio Queue    │
└──────────┬───────────┘
           │ HTTPS/HTTP + Socket.IO
           │
┌──────────▼───────────────────────────────────┐
│ Fastify Server                               │
│                                             │
│  HTTP API        Realtime Gateway            │
│       └──────────────┬─────────────────────┐ │
│                      ▼                     │ │
│             Authoritative Game Engine      │ │
│             - Room aggregate               │ │
│             - State machine                │ │
│             - Deadline scheduler           │ │
│             - Rule settlement              │ │
│             - Permission projection        │ │
│                      │                     │ │
│         In-memory repository + audit log   │ │
└──────────┬─────────────────────────────────┘ │
           │                                   │
           │ HTTP + Socket.IO                  │
┌──────────▼───────────┐                       │
│ Player Web × 6/7     │◄──────────────────────┘
│ Vue, always silent   │
└──────────────────────┘
```

### 4.1 服务端职责

- 管理管理员会话、房间、玩家座位和连接状态。
- 分配身份并保存私密游戏数据。
- 驱动状态机和权威倒计时。
- 校验行动身份、目标、阶段、存活状态和重复提交。
- 结算夜间行动、投票、猎人技能和胜负。
- 为不同客户端生成不同的可见状态投影。
- 向法官端发送语音任务，并等待播放确认。

### 4.2 法官端职责

- 登录、创建和管理房间。
- 展示匿名化流程状态、在线状态和提交完成情况。
- 维护唯一的语音播放队列。
- 对每个语音任务返回成功、失败或中断结果。
- 检测页面可见性、网络连接、Wake Lock 和音频能力。
- 不保存或推导玩家身份和具体行动结果。

### 4.3 玩家端职责

- 加入房间、保存座位恢复令牌并恢复会话。
- 显示本人的可见状态和身份牌。
- 在允许的阶段提交一次行动。
- 显示投票、准备、死亡和游戏结束信息。
- 不创建任何音频对象，不加载游戏语音资源。

## 5. Monorepo 目录规划

```text
apps/
  server/
    src/
      auth/
      config/
      http/
      realtime/
      room/
      game/
        engine/
        machine/
        rules/
        scheduler/
        projection/
      audio/
      logging/
      app.ts
      main.ts
  web/
    src/
      judge/
      player/
      shared/
      router/
      stores/
      main.ts
    public/audio/
packages/
  protocol/
    src/
      events.ts
      schemas.ts
      dto.ts
      errors.ts
  game-core/
    src/
      types.ts
      deck.ts
      rules.ts
      settlement.ts
      victory.ts
      voting.ts
tests/
  e2e/
Dockerfile
docker-compose.yml
pnpm-workspace.yaml
```

法官端和玩家端建议使用同一个 Vue 应用中的不同路由和独立布局。构建结果仍是一个静态站点，可以复用连接、协议、错误处理和基础组件，但玩家构建代码中不得导入法官音频模块。

## 6. 领域模型

### 6.1 核心类型

```ts
type RoomId = string;
type PlayerId = string;       // 服务端内部随机 ID
type SeatNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;
type RoundNumber = number;

type Role =
  | "wolf"
  | "white_wolf"
  | "seer"
  | "witch"
  | "hunter"
  | "wild_child"
  | "fox"
  | "reviver"
  | "villager";
type Camp = "wolves" | "good" | "fox";

type PlayerStatus = "alive" | "dead";
type ConnectionStatus = "online" | "offline";

interface Player {
  id: PlayerId;
  seat: SeatNumber;
  remark: string;
  resumeTokenHash: string;
  connectionStatus: ConnectionStatus;
  joinedAt: number;
  role?: Role;
  status: PlayerStatus;
  skillsDisabled: boolean;
  deathCauses: DeathCause[];
  ready: boolean;
}
```

野孩子的原始身份始终保存为 `wild_child`。单局状态另外保存其榜样座位；榜样死亡后由服务端动态计算野孩子的有效阵营为 `wolves`，用于狼人行动资格、预言家查验和胜负判断。榜样信息只投影给野孩子本人。选择限时 30 秒，超时由服务端随机选择其他存活玩家。

白狼王的有效阵营始终为 `wolves`；狐狸的有效阵营为独立的 `fox`，但预言家基础查验将所有非狼人阵营统一映射为“好人”。单局状态保存狐狸当夜反转目标和累计成功次数、复生者当夜目标和全局已用状态。玩家被复活时设置 `skillsDisabled=true`，角色与阵营保持不变；该标记禁止全部主动和被动角色技能，但不会禁止普通投票，也不会禁止狼人阵营参与狼刀。

玩家对外使用座位号和公开备注；随机 `PlayerId` 和恢复令牌不参与播报，也不暴露给其他玩家。备注由共享协议限制为去除首尾空格后的 0～16 个可见字符，仅允许本人在首局 `waiting` 阶段修改，服务端保存成功后广播新快照。

### 6.2 房间聚合

```ts
interface RoomState {
  roomId: RoomId;
  status: "waiting" | "playing" | "round_ended" | "closed";
  capacity: 5 | 6 | 7;
  config: GameConfig;
  players: Map<PlayerId, Player>;
  seatIndex: Map<SeatNumber, PlayerId>;
  round: GameRound | null;
  createdAt: number;
}
```

`GameConfig` 保存稳定的 `gameModeId`，不接受独立人数配置。服务端从共享的模式目录解析 `capacity` 并保存为房间派生字段；模式目录同时提供显示名称和固定牌组，保证相同人数可以安全扩展多个特殊局。

服务端 MVP 同时最多保存一个未关闭房间。房间号仍需要执行唯一性校验，避免未来扩展多房间时改变接口语义。

### 6.3 单局状态

```ts
interface GameRound {
  roundNumber: RoundNumber;
  nightNumber: number;
  phase: GamePhase;
  phaseInstanceId: string;
  phaseStartedAt: number;
  phaseDeadlineAt: number | null;
  pausedAt: number | null;
  remainingMsWhenPaused: number | null;
  actions: RoundActions;
  witchInventory: {
    antidoteAvailable: boolean;
    poisonAvailable: boolean;
    antidoteEverUsed: boolean;
  };
  pendingDeaths: PendingDeath[];
  publicDeaths: PublicDeath[];
  history: GameHistoryEntry[];
  winner: Camp | null;
}
```

`phaseInstanceId` 每次进入新阶段时重新生成。所有行动、计时器和播放确认都必须携带该 ID，用于拒绝迟到请求。

## 7. 游戏状态机设计

### 7.1 状态原则

- 每个阶段是互斥状态，不使用多个布尔值组合表达阶段。
- 只有服务端状态机可以切换阶段。
- 阶段进入、退出、超时、暂停和恢复都产生内部领域事件。
- 状态切换和结算必须在同一个房间串行执行队列中完成。
- 所有外部请求转化为命令，校验通过后才产生领域事件。

### 7.2 一级状态

```ts
type GamePhase =
  | "waiting_for_players"
  | "dealing"
  | "wild_child_open_audio"
  | "wild_child_choice"
  | "wild_child_close_audio"
  | "night_begin_audio"
  | "reviver_open_audio"
  | "reviver_action"
  | "reviver_close_audio"
  | "wolves_open_audio"
  | "wolves_action"
  | "wolves_close_audio"
  | "witch_open_audio"
  | "witch_action"
  | "witch_close_audio"
  | "fox_open_audio"
  | "fox_action"
  | "fox_close_audio"
  | "seer_open_audio"
  | "seer_action"
  | "seer_result_audio"
  | "seer_close_audio"
  | "night_settlement"
  | "day_announcement_audio"
  | "last_words"
  | "day_speech"
  | "speech_end_audio"
  | "vote_round_1"
  | "tie_speech"
  | "vote_round_2"
  | "vote_result_audio"
  | "exile_settlement"
  | "white_wolf_result_audio"
  | "hunter_action"
  | "hunter_result_audio"
  | "victory_settlement"
  | "round_ended"
  | "paused";
```

开发时可以在状态机内部进一步拆分播报队列，但对客户端只暴露稳定、可理解的公共阶段名称。

### 7.3 夜间主流程

```text
夜晚开始播报
  → 第一夜野孩子睁眼播报 → 选择榜样 → 野孩子闭眼播报（仅野孩子局）
  → 第二夜起复生者选择次日复活目标（仅白狼狐狸复生局）
  → 狼人睁眼播报 → 狼人行动 → 狼人闭眼播报
  → 女巫睁眼播报 → 女巫行动 → 女巫闭眼播报
  → 狐狸行动（仅白狼狐狸复生局）
  → 预言家睁眼播报 → 预言家行动 → 结果已发送播报 → 闭眼播报
  → 夜间统一结算
  → 天亮及死亡结果播报
  → 遗言 / 猎人 / 胜负检查
  → 白天发言
```

`game_start.m4a` 仅在每局第一夜加入夜晚开始任务；第二夜及以后复用 `night_begin_audio` 阶段时只播放 `night_begin.m4a`。野孩子局第一夜在 `night_begin_audio` 完成后依次进入 `wild_child_open_audio`、`wild_child_choice` 和 `wild_child_close_audio`，榜样选择完成并确认闭眼语音播放结束后才进入狼人阶段；后续夜晚跳过这三个阶段。

白狼狐狸复生局第一夜从 `night_begin_audio` 直接进入狼人阶段，不创建复生者语音或行动阶段。第二夜起依次进入 `reviver_open_audio`、`reviver_action`、`reviver_close_audio`；提交时只保存目标和消耗全局技能，不修改目标存活状态。女巫、狐狸、预言家流程全部完成后，`night_settlement` 先结算当夜死亡，再恢复复活目标、清空其死因并设置 `skillsDisabled=true`，随后 `day_announcement_audio` 使用 `revived_player_prefix.m4a` 加座位号公开播报。被复活狼人最早在下一夜参与 `wolves_action`。女巫阶段结束后依次进入 `fox_open_audio`、`fox_action`、`fox_close_audio`，狐狸目标仅保存在服务端私密状态；预言家提交查验时若目标匹配，则反转本次返回值并累加成功次数。狐狸普通狼刀免疫在夜间统一结算时生效；若同夜另有毒杀等死亡原因，仍按其他死因死亡。角色已经死亡、技能失效或复生者技能已经使用后，第二夜起仍播放完整复生者开闭眼语音并采用随机模拟等待。狐狸独立胜利使用 `win_fox.m4a` 播报。

白狼王自爆属于白天即时命令，仅允许 `day_speech`、`tie_speech`、`vote_round_1`、`vote_round_2`。服务端原子地杀死白狼王和目标、写入公开历史并执行胜负判定，然后进入阻塞阶段 `white_wolf_result_audio`，使用 `white_wolf_target_prefix.m4a` 拼接目标座位号。法官端确认播报完成后才进入 `round_ended` 或下一夜；两名玩家都不进入遗言或猎人等死亡后技能链。基础好人/狼人胜负产生后，再检查是否存在存活且累计成功反转次数大于零的狐狸；满足时最终 winner 改为 `fox`。

### 7.4 白天主流程

```text
白天发言开始播报 → 当前玩家提示 → 玩家发言
  → 发言结束播报
  ├─ 仍有玩家 → 下一位玩家提示 → 玩家发言
  └─ 全部结束播报 → 第一轮投票开始播报 → 第一轮投票
       → 投票结束播报 → 记录逐人票型和票数
       ├─ 唯一最高票 → 放逐结果播报 → 遗言 → 遗言结束播报 → 猎人 → 猎人结果播报 → 胜负检查
       ├─ 最高票平票 → 平票结果播报 → 平票发言开始播报 → 平票玩家依次发言
       │    → 每人发言结束播报 → 第二轮投票开始播报 → 第二轮投票 → 投票结束播报
       │    ├─ 唯一最高票 → 放逐结果播报 → 遗言 → 遗言结束播报 → 猎人 → 猎人结果播报 → 胜负检查
       │    └─ 再次平票播报 → 下一夜
       └─ 全部弃票 / 无有效目标 → 无人放逐播报 → 下一夜
```

`speech_end_audio` 和 `vote_result_audio` 是阻塞播报阶段，阶段内 `phaseDeadlineAt` 为空。只有法官端确认整组音频播放完成后，服务端才创建下一位发言、投票或夜晚阶段的截止时间，避免语音与操作计时重叠。

### 7.5 每次死亡后的处理链

每次产生公开死亡后，按以下顺序处理：

1. 将死亡结果写入权威状态，确保同一玩家不会重复死亡。
2. 立即检查胜负；若满足条件，直接进入游戏结束流程。
3. 根据房间的 `lastWordsMode` 和全部死因判断遗言资格并按座位号排队：`standard` 只允许第一夜其他死亡及放逐，`greedy` 允许所有非毒杀死亡；只要包含女巫毒杀就直接排除。
4. 判断死亡猎人是否可以开枪；毒杀猎人不得开枪。
5. 猎人开枪造成死亡后，从步骤 1 重新执行。
6. 全部连锁处理完成且游戏未结束后进入下一正常阶段。

### 7.6 死亡角色模拟阶段

为了避免通过阶段持续时间判断特殊角色是否存活：

- 活角色和死亡角色均进入完全相同的公共阶段和语音流程。
- 所有角色阶段都设置不可区分的随机收尾等待，例如操作完成后随机等待 2～6 秒再进入关闭播报。
- 角色已经死亡或不存在有效行动者时，服务端生成一次虚拟完成时间，分布与正常快速提交后的收尾时间一致。
- 不允许仅对死亡角色固定等待到完整超时，也不允许死亡后立即结束。
- 法官端只看到“阶段进行中 / 阶段完成”，看不到需要行动人数、角色存活情况或目标。

随机等待参数应集中配置并使用加密安全随机数生成器。

## 8. 权威时间与调度器

### 8.1 截止时间模型

倒计时不得依赖 `setInterval` 每秒递减。服务端保存：

```ts
remainingMs = Math.max(0, phaseDeadlineAt - Date.now());
```

服务端只使用一个可取消的截止时间任务触发阶段超时。客户端根据服务端发送的 `serverNow` 和 `deadlineAt` 本地渲染秒数，定期接受服务端校准。

### 8.2 暂停与继续

暂停时：

1. 计算当前剩余毫秒数。
2. 取消阶段超时任务。
3. 保存 `remainingMsWhenPaused`。
4. 状态机进入 `paused`，记录暂停前阶段。
5. 停止发送新的语音任务，并中断当前倒计时。
6. 法官端串行播放“游戏已暂停”即时提示。

继续时：

1. 重新计算 `deadlineAt = Date.now() + remainingMsWhenPaused`。
2. 恢复暂停前阶段。
3. 重建唯一截止时间任务。
4. 广播新的服务端时间和截止时间。
5. 法官端先播放“游戏继续”即时提示，再重试暂停前的待播任务。

重复暂停或继续命令必须幂等处理。

### 8.3 房间串行命令队列

所有可能修改房间状态的命令必须进入同一个串行队列，包括：

- 玩家行动提交。
- 阶段超时。
- 音频播放确认。
- 管理员暂停和继续。
- 玩家结束发言。
- 玩家准备、取消准备或退出。

这样可以避免“最后一个提交”和“阶段超时”同时发生时重复结算。

## 9. 语音播放协议

### 9.1 播放所有权

- 一个房间同一时刻只有一个已认证法官连接拥有 `audio_leader` 权限。
- 首个法官连接负责播放，后续标签页等待。主连接断开后由仍在线的首个有效法官接管待播任务，无人接管时暂停。退出登录立即断开该会话的所有法官连接。
- 玩家协议中不存在播放事件，玩家静态页面也不预加载音频文件。
- 服务端维护待播放任务和已确认任务，不依赖法官端自行决定播报顺序。
- 新的法官语音主连接自动接管播放，无需独立的启用/停用状态；测试音只用于人工现场检查，不参与开局校验。

### 9.2 播放任务

```ts
interface AudioTask {
  taskId: string;
  phaseInstanceId: string;
  sequence: number;
  clips: Array<{
    file: string;
    pauseAfterMs?: number;
  }>;
  purpose: "phase_open" | "phase_close" | "announcement" | "countdown";
  blocking: boolean;
}
```

动态句子通过多个预录片段组成一个原子任务。法官端必须按 `clips` 顺序播放，任务之间禁止重叠。

房间满员、下一局全员准备、暂停/恢复、法官断线/重连属于不推进游戏状态的即时提示。它们与服务端任务共用法官端同一串行播放队列，但不发送 received/completed ACK；只有当前 `audio_leader` 可以根据房间快照变化生成房间和暂停提示。角色操作超时仍由服务端标记，并把 `action_time_end.m4a` 前置到超时结算后的第一条权威任务中。

### 9.3 确认流程

```text
服务端创建 AudioTask
  → 法官端返回 received
  → 法官端顺序播放
  → 成功：audio.completed(taskId)
  → 失败：audio.failed(taskId, errorCode)
```

- 阻塞型任务未收到 `completed` 前，状态机不得进入依赖该播报的下一阶段。
- `taskId` 必须幂等；法官端记录最近完成的任务，重复收到时只返回确认，不重复播放。
- 播放失败后服务端自动暂停游戏并保留当前任务；管理员继续游戏后，语音主连接自动重试该任务。
- 播放失败时法官端尝试播放一次 `audio_error.m4a` 备用提示；备用提示失败不影响错误上报和自动暂停。
- 最后一个法官端断线后服务端自动暂停流程。重连成为语音主连接后点击继续恢复播放，不要求测试音确认。
- “重新播放当前语音”创建新的播放尝试 ID，但引用同一业务任务，不改变游戏结算状态。

### 9.4 音频状态与可选测试

法官连接取得 `audio_leader` 后自动创建或恢复播放队列，并接收当前待播放任务。页面同时尝试获取 Screen Wake Lock，并监听 `visibilitychange`、网络状态、播放中断和音频错误。

管理员可在没有正式语音任务播放时点击测试按钮播放 `audio_test.m4a`。测试结果不写入服务端状态，也不影响开始游戏。浏览器无法可靠检测系统是否静音或实际音量，因此测试音只能作为现场人工检查，界面不能声称已自动验证扬声器音量。

## 10. 身份认证与会话恢复

### 10.1 管理员

- 用户名固定为 `admin`。
- 镜像或运行环境中只保存管理员密码的 Argon2id 哈希，不保存明文密码。
- 登录成功后签发高熵随机会话 ID，使用 `HttpOnly`、`SameSite=Strict` Cookie 保存。
- 会话只保存在服务端内存中；服务重启后管理员重新登录。
- 登录失败返回统一错误，不在日志中记录密码。

固定密码 `123456` 仅用于满足当前 MVP 需求。部署文档必须明确该密码只适用于可信局域网，不适用于公网环境。

### 10.2 玩家座位令牌

玩家首次加入成功后，服务端返回高熵 `resumeToken`：

- 玩家端将令牌保存在当前标签页的 `sessionStorage` 中，不写入 URL、日志或持久化数据库。
- 服务端只保存令牌哈希。
- 令牌绑定房间 ID 和玩家内部 ID。
- 页面刷新或 Socket 短暂断线时使用该令牌恢复同一座位和提交状态。
- 不同标签页拥有独立的 `sessionStorage`，因此同一浏览器可以在不同标签页占用多个座位，令牌不会互相覆盖。
- 游戏开始后，没有有效令牌的客户端不能加入或恢复其他座位。
- “游戏开始后不允许重新加入”解释为：不能创建新座位，也不能在丢失原令牌后认领旧座位；持有原令牌的同一标签页进行网络重连不属于重新加入。
- 下一局等待阶段主动退出后，立即撤销令牌并释放座位。

玩家令牌需要由 JavaScript 发送，因此不能获得 `HttpOnly` Cookie 的保护。前端必须配合严格 CSP、禁止第三方脚本、避免 `v-html` 和执行依赖安全审计，降低 XSS 读取令牌的风险。

### 10.3 Socket 握手

- 管理员 Socket 握手复用 HTTP Cookie。
- 玩家 Socket 在握手 `auth` 中发送当前标签页的座位令牌。
- 玩家调用 HTTP 快照或操作接口时通过 `Authorization: Bearer <token>` 发送座位令牌。

连接建立后服务端解析为：

```ts
type Principal =
  | { kind: "judge"; sessionId: string }
  | { kind: "player"; roomId: RoomId; playerId: PlayerId }
  | { kind: "anonymous" };
```

每个事件处理器都必须校验 `Principal`，不能只依赖前端是否显示按钮。

## 11. 状态投影与信息隔离

服务端内部完整状态绝不直接序列化给客户端。分别实现三个投影函数：

```ts
projectForJudge(roomState): JudgeView;
projectForPlayer(roomState, playerId): PlayerView;
projectForAnonymous(roomState): PublicRoomView;
```

### 11.1 法官投影

允许包含：

- 房间号、人数配置和阶段名称。
- 玩家座位号、在线状态、公开生死状态。
- 玩家公开备注。
- 当前阶段是否已完成必要提交的匿名状态。
- 倒计时、暂停状态和语音状态。
- 游戏结束后的全部身份。
- 游戏进行中由管理员主动请求的单个座位身份；该信息使用独立鉴权接口返回，不进入常规法官快照。
- 已公开的夜间死亡记录，以及投票结束后的逐人票型、票数和结算结果。

禁止包含：

- 未经管理员主动请求的游戏中身份，以及一次性返回多名玩家身份的批量接口。
- 当前行动对应的角色座位号。
- 击杀、用药、查验和投票的具体目标。
- “需要提交人数”等可能反推出角色是否存活的信息。

### 11.2 玩家投影

允许包含：

- 自己的座位、身份、生死、已提交状态和可用操作。
- 所有座位的公开备注，以及本人在首局开始前修改备注的能力。
- 公开死亡信息、公共阶段和公共倒计时。
- 当前阶段允许选择的目标列表。
- 仅属于本人的查验结果、女巫药物状态等私密信息。
- 游戏结束后的全部身份。
- 已公开的夜间死亡记录，以及投票结束后的逐人票型、票数和结算结果。

目标列表必须由服务端计算后发送，提交时服务端仍需要重新校验。

### 11.3 防止侧信道泄露

- 不同角色的拒绝响应使用统一的业务错误结构和近似响应路径。
- 日志不记录完整身份、查验结果和行动目标。
- 法官端提交状态不展示角色名称或需要提交人数。
- 死亡角色阶段采用统一语音和随机收尾策略。
- 玩家端不接收其他玩家的私密事件，即使前端会忽略也不允许发送。

## 12. HTTP API 设计

统一前缀：`/api/v1`

| 方法 | 路径 | 权限 | 用途 |
| --- | --- | --- | --- |
| POST | `/auth/login` | 匿名 | 管理员登录 |
| POST | `/auth/logout` | 管理员 | 注销管理员会话 |
| GET | `/session` | 任意 | 返回当前会话类型和最小恢复信息 |
| POST | `/rooms` | 管理员 | 创建房间 |
| DELETE | `/rooms/:roomId` | 管理员 | 关闭房间 |
| POST | `/rooms/:roomId/rebuild` | 管理员 | 二次确认后重建房间 |
| POST | `/rooms/:roomId/join` | 匿名 | 玩家加入并分配座位 |
| DELETE | `/rooms/:roomId/players/:seat` | 管理员 | 等待开局或局后移出玩家并撤销其会话 |
| GET | `/rooms/:roomId/players/:seat/role` | 管理员 | 游戏开始后按座位单独查看玩家身份 |
| POST | `/rooms/:roomId/leave` | 玩家 | 结束后退出并释放座位 |
| GET | `/rooms/:roomId/snapshot` | 已认证 | 获取权限范围内状态快照 |
| GET | `/health/live` | 匿名 | 进程存活检查 |
| GET | `/health/ready` | 匿名 | 服务可用检查 |

实时游戏操作主要通过 Socket.IO 提交，HTTP 快照用于首次加载和重连兜底。

### 12.1 统一响应格式

成功响应：

```json
{
  "ok": true,
  "data": {}
}
```

失败响应：

```json
{
  "ok": false,
  "error": {
    "code": "ROOM_ALREADY_STARTED",
    "message": "游戏已经开始，无法加入"
  }
}
```

客户端只根据稳定错误码处理逻辑，中文文案可以独立调整。

## 13. Socket.IO 事件协议

### 13.1 服务端到客户端

| 事件 | 接收方 | 内容 |
| --- | --- | --- |
| `state.snapshot` | 法官 / 玩家 | 当前权限范围的完整快照 |
| `state.updated` | 法官 / 玩家 | 新版本快照或受控增量 |
| `phase.changed` | 法官 / 玩家 | 公共阶段、时间和实例 ID |
| `connection.status` | 法官 | 玩家在线状态变化 |
| `audio.task` | 法官 | 语音播放任务 |
| `audio.control` | 法官 | 暂停、清队列或恢复指令 |
| `system.error` | 对应客户端 | 可安全展示的错误 |
| `session.revoked` | 对应客户端 | 会话被替换或撤销 |

### 13.2 客户端到服务端

| 事件 | 发送方 | 用途 |
| --- | --- | --- |
| `game.start` | 法官 | 开始首局或下一局 |
| `game.pause` | 法官 | 暂停游戏 |
| `game.resume` | 法官 | 继续游戏 |
| `audio.received` | 法官 | 已接收播放任务 |
| `audio.completed` | 法官 | 播放成功 |
| `audio.failed` | 法官 | 播放失败或中断 |
| `audio.replay` | 法官 | 重播当前任务 |
| `action.submit` | 玩家 | 提交角色操作或投票 |
| `speech.finish` | 当前发言玩家 | 提前结束发言或遗言 |
| `player.ready` | 玩家 | 准备下一局 |
| `player.unready` | 玩家 | 取消准备 |

### 13.3 命令通用字段

```ts
interface ClientCommand<T> {
  commandId: string;
  roomId: RoomId;
  phaseInstanceId?: string;
  expectedVersion: number;
  payload: T;
}
```

- `commandId` 用于请求幂等和网络重试。
- `phaseInstanceId` 防止上一阶段迟到请求污染当前阶段。
- `expectedVersion` 用于识别客户端状态过旧；拒绝后返回最新快照。
- 每个命令必须通过 Socket acknowledgement 返回明确成功或错误。

## 14. 行动校验与幂等

### 14.1 校验顺序

每次操作按固定顺序校验：

1. 会话有效且属于目标房间。
2. 房间和游戏仍存在。
3. `phaseInstanceId` 与当前阶段一致。
4. 当前玩家身份和存活状态符合规则。
5. 当前阶段允许该操作类型。
6. 玩家尚未在该阶段提交。
7. 目标玩家存在且符合目标规则。
8. 女巫药物、夜数、自救等资源条件符合规则。
9. 写入行动并标记 `commandId` 已处理。
10. 检查是否满足提前结束条件。

### 14.2 幂等记录

每个房间保存最近一段时间的命令结果：

```ts
Map<CommandId, CommandResult>
```

同一 `commandId` 再次到达时直接返回第一次结果，不重复写入或结算。阶段结束后仍保留最近若干命令，直到本局结束。

### 14.3 版本号

房间每次成功状态变更后将 `version` 加一。所有推送包含版本号。客户端发现版本跳跃时主动请求完整快照，不自行合并不连续增量。

## 15. 核心规则实现

### 15.1 游戏模式与发牌

- 协议层维护稳定模式 ID 及其显示名称、人数和牌组定义，当前为 `standard_5`、`standard_6`、`wild_child_6`、`standard_7`、`white_wolf_fox_reviver_7`。
- `game-core` 必须按 `gameModeId` 获取固定牌组，并校验实际座位数等于该模式人数；禁止根据座位数反推模式。
- 使用 Node.js 加密安全随机源进行 Fisher–Yates 洗牌。
- 发牌后执行牌组数量断言。
- 身份分配只保存在服务端完整状态中。

### 15.2 狼人结算

- 每名存活狼人独立提交存活目标或空刀。
- 超时未提交按空刀处理。
- 统计非空目标票数。
- 唯一最高票为击杀目标。
- 最高票并列或全部空刀时无人被狼刀。

### 15.3 女巫结算

- 女巫阶段读取已确定的狼刀目标。
- 使用过解药后，后续夜晚玩家投影中不包含狼刀目标。
- 第一夜允许女巫对自己使用解药，后续夜晚禁止。
- 同一晚只允许解药、毒药或不使用三者之一。
- 解药抵消当晚狼刀；毒药独立产生毒杀死亡原因。
- 药物在合法提交成功时即锁定消耗，避免重试重复使用。

### 15.4 预言家查验

- 只能查验其他存活玩家。
- 返回结果只区分 `wolf` 和 `good`。
- 查验结果只进入预言家本人的状态投影。
- 同一阶段刷新后仍可查看本次结果，阶段结束后是否保留由界面需求决定；服务端至少保留到本局结束，但不对其他客户端暴露。

### 15.5 猎人

- 死亡原因集合包含 `witch_poison` 时不能开枪。
- 其他符合条件的死亡进入猎人行动阶段。
- 可选择一名当前存活玩家或不开枪。
- 开枪死亡后立即执行胜负检查和可能的连锁猎人处理。

### 15.6 投票

- 只有存活玩家具有投票资格。
- 可投存活玩家或弃票。
- 超时未提交按弃票。
- 第一轮唯一最高票被放逐；平票进入平票发言。
- 第二轮投票的候选人限定为第一轮平票玩家。
- 第二轮再次平票或无有效最高票时无人出局。

### 15.7 胜负

```ts
function determineWinner(players: Player[]): Camp | null {
  const aliveWolves = players.filter(isAliveWolf).length;
  const aliveGood = players.filter(isAliveGood).length;

  if (aliveWolves === 0) return "good";
  if (aliveGood === 0) return "wolves";
  return null;
}
```

每次状态写入死亡结果后立即调用，不能只在一个大阶段结束时调用。

## 16. 前端实现

### 16.1 路由

```text
/                  入口与会话恢复
/judge/login       管理员登录
/judge/room        法官房间与游戏控制
/join              玩家输入房间号
/play              玩家身份、行动和公共状态
```

### 16.2 玩家端界面状态

- 身份牌默认遮盖，必须长按或明确点击才显示。
- 页面进入后台、失焦或重新恢复前台时立即遮盖身份牌。
- 行动按钮应适配单手操作，提交前进行明确确认。
- 提交成功后立即锁定操作区，只显示“已提交”。
- 网络未确认前显示“正在提交”，不能乐观地当作成功。
- 重连后完全以服务端快照覆盖本地游戏状态。

### 16.3 法官端界面状态

- 顶部固定显示网络、语音、页面可见性和暂停状态。
- 主区域显示当前公共阶段、倒计时和匿名提交状态。
- 危险操作（关闭、重建房间）必须二次确认。
- 语音失败覆盖普通操作界面，优先引导恢复。
- 禁止在法官端开发调试面板中展示完整游戏状态；开发环境也应使用脱敏投影。

### 16.4 断线处理

- 客户端断线后停止接受新的本地操作。
- 重连成功先请求完整快照，再恢复界面。
- 玩家重连不改变座位和提交状态。
- 法官重连后游戏保持暂停；新语音主连接自动启用，管理员点击继续后恢复待播任务。

## 17. 日志、监控与脱敏

### 17.1 日志字段

允许记录：

- 请求 ID、连接 ID、房间号、阶段、阶段实例 ID。
- 玩家座位号、命令类型、成功或错误码。
- 状态版本、阶段耗时、重连和音频错误。

禁止记录：

- 管理员密码、Cookie、恢复令牌。
- 完整身份分配表。
- 狼人目标、女巫操作、预言家结果等私密内容。

### 17.2 日志等级

- `info`：服务启动、房间生命周期、公共阶段切换。
- `warn`：非法操作、连接异常、快照版本不一致。
- `error`：状态机异常、语音失败、未捕获异常。
- `debug`：仅开发环境开启，仍执行相同的敏感字段脱敏。

### 17.3 健康检查

- `/health/live`：进程能够响应即成功。
- `/health/ready`：配置加载完成、静态资源和音频清单校验通过后成功。
- 启动时检查 PRD 音频清单中的全部文件是否存在且文件名正确。

## 18. 安全设计

- 所有 HTTP 和 Socket 输入均使用 Zod 校验，拒绝额外危险字段。
- 管理员登录接口设置局域网内的基础速率限制。
- 管理员 Cookie 默认 `HttpOnly`、`SameSite=Strict`；使用 HTTPS 时增加 `Secure`。
- 玩家座位令牌只保存在当前标签页 `sessionStorage`，不进入 URL、错误上报或日志。
- 设置 CSP、`X-Content-Type-Options`、合理的 frame 限制等安全响应头。
- 房间号不是认证凭据，任何私密操作都必须依赖会话。
- 服务端不信任客户端提交的身份、座位、生死、倒计时或角色资源。
- 音频文件只包含公共播报内容，不生成包含私密目标的音频 URL。
- Docker 容器使用非 root 用户运行，并设置只读文件系统；只为必要临时目录提供写权限。
- 默认只监听部署配置指定的局域网接口，不配置公网暴露。

局域网内若使用纯 HTTP，Cookie 无法使用 `Secure`。正式现场建议通过本地可信证书或反向代理提供 HTTPS；如果 MVP 暂时使用 HTTP，必须在部署说明中记录这一限制。

## 19. 测试策略

### 19.1 单元测试

重点覆盖纯规则函数：

- 5/6/7 人标准局与 6 人野孩子局的模式人数、牌组数量，以及模式与实际座位数不匹配时的拒绝路径。
- 洗牌后每人恰好一个身份。
- 狼人多数票、平票、空刀和超时。
- 女巫第一夜自救、后续不能自救、药物消耗和同夜单药。
- 解药抵消狼刀、毒药独立死亡。
- 毒杀猎人不能开枪，其他死亡可以开枪。
- 两轮投票和平票规则。
- 每种死亡顺序下的即时胜负判断。
- 标准/贪婪两种模式下第一夜、后续夜晚、白天放逐及“毒杀与其他死因并存”时的遗言资格，验证毒杀始终无遗言。

### 19.2 状态机测试

使用虚拟时钟，不等待真实秒数：

- 正常完整对局路径。
- 所有人提前提交后阶段提前结束。
- 操作与超时同时发生只结算一次。
- 暂停冻结时间，恢复使用剩余时间。
- 旧阶段请求被拒绝。
- 法官播放失败后自动暂停。
- 法官重连后不重复已经完成的语音任务。
- 死亡角色仍经过标准语音和模拟等待。
- 猎人连锁死亡及中途胜负结束。

### 19.3 API 与协议测试

- 未认证、错误角色、错误房间和过期令牌。
- 玩家无法读取其他玩家身份和私密状态。
- 对局中的法官快照不包含身份和私密行动目标，管理员可通过独立接口按座位查看身份。
- 重复 `commandId` 返回相同结果。
- 快照版本跳跃后的恢复。
- 游戏开始后无令牌客户端不能加入。

### 19.4 端到端测试

Playwright 同时启动一个法官上下文和 6/7 个独立玩家上下文：

1. 登录并创建房间。
2. 多玩家依次加入并获得稳定座位。
3. 刷新后恢复原座位。
4. 启用模拟语音并开始游戏。
5. 完成夜间、白天、投票、猎人和结算。
6. 随机断开一个玩家后重连。
7. 法官刷新后验证暂停和语音重新确认。
8. 游戏结束后全员准备并开始下一局。
9. 验证座位不变、身份和资源全部重置。

浏览器自动化无法完全替代真机音频验证。发布前必须至少使用 Android Chrome、桌面 Chrome 和一台 iPhone Safari 完成现场测试。

## 20. Docker 与部署

### 20.1 构建流程

使用多阶段 Dockerfile：

1. 安装锁定依赖。
2. 执行类型检查和测试。
3. 构建 Vue 静态资源。
4. 构建服务端 JavaScript。
5. 将服务端产物、网页产物和音频资源复制到精简运行镜像。
6. 使用非 root 用户启动 Node.js。

### 20.2 运行配置

```text
PORT=3000
HOST=0.0.0.0
ADMIN_PASSWORD_HASH=<argon2id hash>
SESSION_SECRET=<random secret>
LOG_LEVEL=info
TRUST_PROXY=false
```

管理员密码哈希和会话密钥不得提交到 Git。可以提供生成命令和 `.env.example`，但示例中只放占位值。

### 20.3 启动检查

服务启动失败条件：

- 环境变量格式不合法。
- 管理员密码仍是明文配置。
- 会话密钥长度不足。
- 网页静态资源缺失。
- 音频清单缺少文件。
- 同一音频文件名重复或扩展名不符合要求。

### 20.4 现场运行

- Linux 服务端和所有终端连接同一可信局域网。
- 防火墙只允许局域网访问服务端端口。
- 法官优先使用桌面 Chrome，并关闭睡眠和省电限制。
- 开局前执行一次 7 台玩家设备并发连接与测试音检查。
- 服务端重启后不恢复进行中的游戏，管理员重新创建房间。

## 21. 开发规范

- TypeScript 开启 `strict`、`noUncheckedIndexedAccess` 和 `exactOptionalPropertyTypes`。
- 禁止在业务代码中使用无说明的 `any`。
- 共享协议必须从 `packages/protocol` 导入，不允许前后端重复声明。
- 游戏规则层不得直接调用 Socket、HTTP、文件系统或真实计时器。
- 所有随机数和时钟通过依赖注入，确保测试可重复。
- 所有状态切换必须有明确事件名和测试。
- 不允许在 Vue 组件中实现胜负或结算规则。
- Pull Request 至少通过格式化、Lint、类型检查、单元测试和构建。

## 22. 开发阶段划分

### 阶段一：基础工程与协议

- 初始化 pnpm Monorepo、TypeScript、Lint、测试和 Docker。
- 定义角色、阶段、命令、事件、错误码和 Zod Schema。
- 建立 Fastify、Vue 和 Socket.IO 基础连接。

验收结果：网页可连接服务端，协议能够在编译期和运行时校验。

### 阶段二：房间、认证与座位恢复

- 管理员登录和会话。
- 创建、关闭和重建房间。
- 玩家加入、稳定编号、刷新恢复和退出补位。
- 权限投影和基础实时状态。

验收结果：6/7 个独立浏览器可稳定加入、刷新和恢复。

### 阶段三：游戏核心与状态机

- 发牌、夜间角色行动和结算。
- 白天发言、投票、平票和第二轮投票。
- 遗言、猎人、胜负和下一局重置。
- 权威倒计时、暂停和幂等命令。

验收结果：不依赖语音即可通过自动化测试完成完整对局。

### 阶段四：语音队列与流程同步

- 音频清单校验和动态片段组合。
- 法官端启用语音、单队列播放和确认协议。
- 播放失败自动暂停、重播和重连恢复。
- 页面可见性及 Wake Lock 提示。

验收结果：语音不重叠、不跳步，失败时游戏不会静默推进。

### 阶段五：端到端与真机验证

- Playwright 多客户端完整流程。
- Android Chrome、桌面 Chrome 和 iPhone Safari 真机测试。
- 弱网、刷新、断线、重复提交和长时间运行测试。
- Docker 离线部署演练。

验收结果：满足 PRD 第 10 节全部 MVP 验收标准。

## 23. 关键技术风险

| 风险 | 影响 | 应对方式 |
| --- | --- | --- |
| 浏览器拒绝自动播放 | 流程无声音 | 强制用户手势启用、测试音、播放 ACK、失败自动暂停 |
| 法官页面后台或休眠 | 音频和计时中断 | 页面可见性提醒、Wake Lock、推荐桌面 Chrome |
| 音频已播但 ACK 丢失 | 重连后可能重复播报 | 任务 ID 幂等、法官保存最近完成记录、人工确认恢复 |
| 操作提交与超时竞争 | 重复结算 | 房间串行队列、阶段 ID、幂等命令 |
| 私密状态误发给客户端 | 严重游戏信息泄露 | 独立投影类型、协议测试、禁止序列化完整状态 |
| 死亡角色阶段时长泄露 | 场外信息泄露 | 全角色统一随机收尾、法官匿名状态 |
| 手机浏览器兼容差异 | 现场不稳定 | 预录音频统一编码、真机验证、桌面 Chrome 作为推荐环境 |
| 固定弱管理员密码 | 局域网内可被猜测 | 限定可信 LAN、哈希保存、限速；公网化前必须改造认证 |

## 24. MVP 完成定义

技术上同时满足以下条件后，才视为 MVP 开发完成：

1. [产品需求](./product-requirements.md)第 10 节验收标准全部通过。
2. 游戏核心、状态机、权限投影和幂等逻辑具备自动化测试。
3. Playwright 能完成至少一条 6 人局和一条 7 人局完整流程。
4. 法官端音频失败、刷新和断线不会造成自动错误推进或重复结算。
5. 玩家和法官接口响应中不存在越权私密字段。
6. 单 Docker 镜像可在断网 Linux 环境启动并提供全部功能。
7. 桌面 Chrome 和 Android Chrome 完成现场测试，iPhone Safari 完成兼容性记录。
8. 部署说明、环境变量说明、音频清单和现场检查清单齐全。

