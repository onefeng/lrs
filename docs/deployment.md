# 生产部署与现场检查

## 1. 准备环境

目标主机需要 Linux、Docker Engine 和 Docker Compose v2。将[产品需求第 12 节](./product-requirements.md#12-预录语音资产清单)列出的全部 `.m4a` 文件放入 `apps/web/public/audio/`；生产服务会检查文件名、文件存在性和非空内容，缺失时拒绝启动。

```bash
cp .env.example .env
openssl rand -base64 48
node --input-type=module -e "import argon2 from 'argon2'; console.log(await argon2.hash(process.argv[1]))" '替换为强密码'
```

把第一条输出写入 `SESSION_SECRET`，第二条完整输出以单引号包裹后写入 `ADMIN_PASSWORD_HASH`。不要提交 `.env`。密码哈希必须以 `$argon2id$` 开头，会话密钥至少 32 个字符。

## 2. 构建与启动

```bash
docker compose build
docker compose up -d
docker compose ps
curl http://127.0.0.1:3000/api/v1/health/live
```

容器使用非 root 用户、只读根文件系统、最小 Linux capabilities 和独立 `/tmp`。服务重启后不会恢复旧游戏，法官需重新登录并建房。

## 3. 局域网访问

运行 `ip addr` 找到主机局域网 IPv4 地址，玩家访问 `http://主机IP:3000`。仅在可信局域网开放 TCP 3000；若修改 `.env` 中 `APP_PORT`，同步调整防火墙和访问地址。不要把本服务直接暴露到公网；公网或跨网段部署应在受管反向代理后启用 HTTPS。

## 4. 开局前检查

1. 法官使用桌面 Chrome 登录并创建房间。
2. 自动主持时按座位顺序启用玩家设备，听到测试音后确认音量。选择法官播放时语音在法官主连接上自动开启；可选点击“播放测试音”确认设备未静音且现场清晰可闻，测试不影响开局。
3. 保持播放页面前台、屏幕常亮和电源接入；浏览器拒绝 Wake Lock 时手动关闭自动锁屏。
4. 用一台 Android Chrome 和一台 iPhone Safari 验证加入、身份隐藏、刷新恢复与操作提交。
5. 确认所有玩家在线、编号稳定、人数满员后再开始。

## 5. 故障恢复

- 无法访问：检查 `docker compose ps`、主机 IP、端口映射和防火墙。
- 启动失败：运行 `docker compose logs lrs`，修正缺失音频、无效哈希或会话密钥。
- 法官播放模式中语音失败或法官断线：游戏会暂停；恢复前台和网络后点击继续，当前待播任务会在法官主连接上自动重试。
- 页面刷新 404：确认访问容器端口且 `STATIC_DIR` 未被覆盖。
- 需要重置现场：关闭房间或重启容器，然后重新建房；旧玩家令牌不会恢复游戏。
