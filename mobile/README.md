# 量脉 · A股移动量能看板

手机浏览器查看沪深全市场成交额、自选异动及最近交易日分时。Node 24 独立进程负责采集、SQLite 和 SSE，关闭浏览器仍会采集。MIT 许可和原作者署名见仓库根目录 LICENSE。

## 本地启动

安装 Node.js 24 LTS（含 npm），打开终端。第一次安装和构建需要联网，只安装 mobile 的依赖即可。

```sh
git clone --branch codex/mobile-web https://github.com/cofeezzy/ashare-volpulse.git
cd ashare-volpulse/mobile
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm run build
```

复制 `.env.example` 为 `.env`（Windows 使用 `Copy-Item .env.example .env`，Linux 使用 `cp .env.example .env`）。用文本编辑器设置 ACCESS_PASSWORD 为自己的随机长密码（至少 16 个字符）。HITHINK_FINANCE_API_KEY 可留空。运行 `pnpm start`，访问 http://127.0.0.1:8788，浏览器弹出认证窗口，用户名为 `volpulse`。再次启动只需在 mobile 目录运行 `pnpm start`。已有构建产物时也可以直接执行 `node --env-file=.env dist/server.mjs`。

手机验收时将 HOST 改为 0.0.0.0，重启服务，手机连接与电脑相同的可信 Wi-Fi，浏览器打开 http://电脑局域网IPv4:8788。Windows 在 ipconfig 的无线局域网适配器中查看 IPv4。若电脑能打开、手机超时，检查是否使用访客网络或 AP 隔离，再检查 Windows 专用网络防火墙是否允许 Node 的 TCP 8788 来自本地子网。HTTP 局域网验收需要电脑保持开机；公网访问使用下文的 HTTPS 配置。手机主屏安装请使用 HTTPS，在 iOS Safari 的分享菜单选择“添加到主屏幕”，Android 在浏览器菜单选择“安装应用”。离线打开时提示恢复网络。

## 数据流和口径

1. MVP 直接实例化原 PollingScheduler、腾讯/新浪/东财适配器及 AppDatabase。沿用 src/core 的双边时间对齐、集合竞价、午休折叠、昨日同期插值与全天预测。沪深总成交固定取 000001.SH 和 399106.SZ。科创50 为成分股，创业板、科创综指、深证成指使用原项目的板块或全市场口径。
2. 独立服务把状态更新转为同源 SSE 事件，把原异动事件写入 SQLite 并转成网页提醒。通过环境变量接入可选同花顺日历。Electron 窗口、IPC、托盘、系统通知和 safeStorage 仍由桌面入口使用。手机版与投资日志分别管理认证和数据库。
3. 市场首页的同比分母是上一交易日已对齐到相同秒数的累计额。滚动 3/5/10 分钟均调用 evaluateEnergy。预测使用最多 10 个完整历史交易日的分时占比，并对剩余时段做贝叶斯收缩；收盘预测等于实际值。图中 09:31 对应首个闭合分钟，11:30 后紧接 13:01。
4. 股票、ETF 和指数可搜索加入自选。收盘价缺少当日实时快照时取最后可用的分时价格；用分时价格计算的涨跌幅在卡片上标注为相对上一交易日收盘价，除权除息日可能与行情源公布的涨跌幅不同。缺失指标显示为横杠。
5. 本地数据库默认位于 mobile/data/market.sqlite。首次启动由公开接口按可用范围补齐近几个交易日，持续运行后滚动保留 30 个交易日。服务日志输出到标准输出和标准错误。/healthz 仅表示 HTTP 服务存活；行情质量、时间戳、数据源和降级信息请在认证后的首页检查。

## 验证

```sh
pnpm exec tsc -p tsconfig.json
pnpm run build
pnpm test
pnpm run probe
```

probe 在执行机器上分别请求腾讯/新浪快照与腾讯/东财近 5 日分时，校验双边加总、前一交易日同分钟、独立公式复算和收盘预测收敛。快照和分时标签时间可不同，请保留日期与来源一起比对。原项目回归测试从仓库根目录执行 npm install 和 npm test。

2026-12-09 北京时间盘后，Windows Node 24 本地实测（单位均为亿元）：

| 交易日与时点 | 当日沪深累计 | 上一交易日同期 | 当时的全天预测 |
|---|---:|---:|---:|
| 12-09 10:30（腾讯真实分钟回算） | 6,591.11 | 6,517.64 | 15,243.88 |
| 12-09 收盘（实际 API） | 14,218.22 | 15,577.41 | 14,218.22 |

腾讯与东财各返回当日 240 个交易分钟。两源 10:30 双边总额相差 764.94 元，收盘相差 256.67 元。腾讯与新浪收盘快照的沪市成交额相同、深市相差 0.43 元。上表为本地开发验收记录，香港服务器的网络可用性需部署后在该机重新执行探针。

[香港 Ubuntu 购买、SSH、Docker 和 HTTPS 部署教程](DEPLOY.md)
