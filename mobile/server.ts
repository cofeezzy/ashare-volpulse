import { buildEnergyChartDataset } from "../src/shared/chartData";
import {
  MonitorSettingsStore,
  sanitizeMonitorConfig,
} from "../src/main/storage/monitorSettingsStore";
import { WatchlistService } from "../src/main/storage/watchlistService";
import type { MonitorConfig } from "../src/shared/types";
import { buildReplay } from "./replay";
import { createServer, type ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { PollingScheduler } from "../src/main/scheduler";
import {
  TencentProvider,
  SinaProvider,
  EastmoneyProvider,
  HithinkProvider,
} from "../src/main/providers";
import { AppDatabase } from "../src/main/storage/database";
import { aggregateMarketTotalSeries, evaluateEnergy } from "../src/core";
import { toAggregatorBars } from "../src/shared/seriesGuards";
import {
  CORE_INDEX_SYMBOLS,
  OPTIONAL_INDEX_SYMBOLS,
  MARKET_TOTAL_COMPONENTS,
} from "../src/shared/constants";
import type { MarketDashboardState } from "../src/shared/types";

const password = process.env.ACCESS_PASSWORD;
if (!password || password.length < 16)
  throw Error("ACCESS_PASSWORD 至少需要 16 个字符");
const digest = (s: string) => createHash("sha256").update(s).digest();
const expected = digest(
  "Basic " + Buffer.from("volpulse:" + password).toString("base64"),
);
const dataDir = process.env.DATA_DIR || "./data";
mkdirSync(dataDir, { recursive: true });
const db = new AppDatabase(join(dataDir, "market.sqlite"));
const settingsStore = new MonitorSettingsStore(db);
const watchService = new WatchlistService(db);
let monitor = settingsStore.load();
function rules(c: MonitorConfig) {
  const {
    expandThresholdPct,
    shrinkThresholdPct,
    slopeWindow,
    alertsEnabled,
    surgeSlopeThreshold,
    shrinkSlopeThreshold,
    surgeMultipleThreshold,
    shrinkMultipleThreshold,
    cooldownMinutes,
    matchMode,
  } = c;
  return {
    energyConfig: { expandThresholdPct, shrinkThresholdPct, slopeWindow },
    alertConfig: {
      enabled: alertsEnabled,
      slopeWindow,
      surgeSlopeThreshold,
      shrinkSlopeThreshold,
      surgeMultipleThreshold,
      shrinkMultipleThreshold,
      cooldownMinutes,
      matchMode,
    },
  };
}
const tencent = new TencentProvider();
const selected = () =>
  db.getSetting<string[]>("mobile.indices") ?? [
    ...CORE_INDEX_SYMBOLS,
    "000688.SH",
  ];
const core = () => CORE_INDEX_SYMBOLS.filter((s) => selected().includes(s));
const optional = () =>
  OPTIONAL_INDEX_SYMBOLS.filter((s) => selected().includes(s));
const clients = new Set<ServerResponse>();
function publish(event: string, data: unknown) {
  const frame = "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n";
  for (const client of clients) {
    if (client.writableLength > 512_000) client.destroy();
    else client.write(frame);
  }
}
let view: ReturnType<typeof dashboard> | null = null;
function dashboard(state: MarketDashboardState) {
  const m = state.marketTotal;
  const ratios = [3, 5, 10].map(
    (slopeWindow) =>
      m.metrics &&
      evaluateEnergy({
        todaySeries: m.todaySeries,
        prevSeries: m.prevSeries,
        minuteIndex: m.metrics.minuteIndex,
        elapsedSeconds: m.metrics.elapsedSeconds,
        currentTodayCumTurnover: m.cumTurnover,
        prevAuctionTurnover: m.prevAuctionTurnover,
        config: { slopeWindow },
      }).windowMultiple,
  );
  const compact = ({
    todaySeries,
    prevSeries,
    ...rest
  }: MarketDashboardState["indices"][number]) => {
    const bar = todaySeries.at(-1),
      previous = prevSeries.at(-1);
    const quote =
      rest.quote?.tradeDate === state.status.tradeDate ? rest.quote : null;
    const barPrice = state.status.mode === "REPLAY" ? bar?.price : null;
    const closeChange =
      barPrice && previous?.minuteIndex === 239 && previous.price > 0
        ? (barPrice / previous.price - 1) * 100
        : null;
    return {
      ...rest,
      quote,
      price: quote?.price ?? barPrice ?? null,
      changePct: quote?.changePct ?? closeChange,
      barChange: !quote && closeChange != null,
    };
  };
  const { shReference, ...market } = m;
  return {
    status: state.status,
    market,
    ratios,
    indices: state.indices.map(compact),
    watchlist: db.getWatchlist().flatMap((item) => {
      const found = [...state.watchlist, ...state.indices].find(
        (x) => x.symbol === item.symbol,
      );
      return found ? [compact(found)] : [];
    }),
    alerts: db.getAlertEvents(undefined, 100),
  };
}
let quality = "";
const scheduler = new PollingScheduler({
  database: db,
  primarySnapshotProvider: tencent,
  secondarySnapshotProvider: new SinaProvider(),
  primaryIntradayProvider: tencent,
  secondaryIntradayProvider: new EastmoneyProvider(),
  hithinkProvider: new HithinkProvider({
    secretStore: {
      getApiKey: () => process.env.HITHINK_FINANCE_API_KEY || null,
    },
  }),
  ...rules(monitor),
  configuredIntervalSec: monitor.pollingIntervalSec,
  enabledCoreIndices: core(),
  enabledOptionalIndices: optional(),
  onStateUpdate(state) {
    const { tradeDate, prevTradeDate } = state.status;
    if (
      tradeDate &&
      prevTradeDate &&
      db.getSetting("mobile.previous." + tradeDate) !== prevTradeDate
    )
      db.setSetting("mobile.previous." + tradeDate, prevTradeDate);
    view = dashboard(state);
    publish("market", view);
    const status = [
      state.status.phase,
      state.status.activeSnapshotProvider,
      ...state.status.degradedReasons,
    ].join(" ");
    if (status !== quality) {
      quality = status;
      console.info(new Date().toISOString(), status);
    }
  },
  onAlertTriggered(event) {
    db.insertAlertEvent(event);
    publish("alert", event);
  },
});
const root = fileURLToPath(new URL("./public/", import.meta.url));
const assets = new Set(readdirSync(root));
const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
};
const server = createServer(async (req, res) => {
  const reply = (status: number, obj: unknown) => {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
    });
    res.end(JSON.stringify(obj));
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
  );
  try {
    const url = new URL(req.url || "/", "http://localhost"),
      p = url.pathname;
    if (p === "/healthz") return reply(200, { ok: true });
    if (!timingSafeEqual(expected, digest(req.headers.authorization || ""))) {
      res.setHeader(
        "WWW-Authenticate",
        'Basic realm="VolPulse", charset="UTF-8"',
      );
      return reply(401, { error: "需要登录" });
    }
    if (req.method === "POST") {
      if (
        req.headers["content-type"] !== "application/json" ||
        req.headers["x-volpulse"] !== "1"
      )
        return reply(403, { error: "请求格式错误" });
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 4096)
          return reply(413, { error: "请求过大" });
      }
      let input;
      try {
        input = JSON.parse(body);
      } catch {
        return reply(400, { error: "无效 JSON" });
      }
      if (
        p === "/api/monitor" &&
        input &&
        typeof input === "object" &&
        !Array.isArray(input)
      ) {
        const { enabledCoreIndices, enabledOptionalIndices, ...patch } = input;
        monitor = settingsStore.update(patch);
        const config = rules(monitor);
        scheduler.updateEnergyConfig(config.energyConfig);
        scheduler.updateAlertConfig(config.alertConfig);
        scheduler.updatePollingInterval(monitor.pollingIntervalSec);
      } else if (
        p === "/api/watch-rule" &&
        db.getWatchlist().some((w) => w.symbol === input?.symbol)
      ) {
        watchService.update(input);
      } else if (
        p === "/api/watch-order" &&
        Array.isArray(input?.symbols) &&
        input.symbols.every((s: unknown) => typeof s === "string")
      ) {
        watchService.reorder(input.symbols);
      } else if (
        p === "/api/read" &&
        (input?.all === true || Number.isInteger(input?.id))
      ) {
        if (input.all === true) db.markAllAlertEventsRead();
        else db.markAlertEventRead(input.id);
        if (view) {
          view.alerts = db.getAlertEvents(undefined, 100);
          publish("market", view);
        }
        return reply(200, { ok: true });
      } else if (p === "/api/refresh") {
        await scheduler.refreshNow({ forceReconcile: true });
        return reply(200, { ok: true });
      } else if (
        p === "/api/indices" &&
        Array.isArray(input?.symbols) &&
        input.symbols.every((s: string) =>
          [...CORE_INDEX_SYMBOLS, ...OPTIONAL_INDEX_SYMBOLS].some(
            (x) => x === s,
          ),
        )
      ) {
        db.setSetting("mobile.indices", input.symbols);
        scheduler.updateEnabledCoreIndices(core());
        scheduler.updateEnabledOptionalIndices(optional());
      } else if (
        p === "/api/watch" &&
        /^\d{6}\.(SH|SZ)$/.test(input?.symbol) &&
        typeof input.symbol === "string"
      ) {
        const rows = db.getWatchlist();
        if (input.remove === true) db.removeWatchlistItem(input.symbol);
        else if (
          typeof input.name === "string" &&
          input.name.length <= 60 &&
          rows.length < 60
        ) {
          const existing = rows.find((x) => x.symbol === input.symbol);
          db.upsertWatchlistItem(
            existing ?? {
              symbol: input.symbol,
              name: input.name || input.symbol,
              sortOrder: Math.max(-1, ...rows.map((x) => x.sortOrder)) + 1,
              alertEnabled: true,
              customThresholdsJson: null,
            },
          );
        } else return reply(400, { error: "自选数量或名称超限" });
      } else return reply(400, { error: "参数无效" });
      void scheduler.refreshNow().catch(() => console.error("采集刷新失败"));
      return reply(200, { ok: true });
    }
    if (req.method !== "GET") return reply(405, { error: "方法无效" });
    if (p === "/api/chart") {
      const market = scheduler.getLatestState();
      if (!market) return reply(503, { error: "等待采集" });
      const symbol = url.searchParams.get("symbol") || "MARKET_TOTAL";
      if (
        symbol !== "MARKET_TOTAL" &&
        ![...market.indices, ...market.watchlist].some(
          (x) => x.symbol === symbol,
        )
      )
        return reply(404, { error: "标的当前未受监控" });
      return reply(
        200,
        buildEnergyChartDataset({
          market,
          symbol,
          alerts: db.getAlertEvents(
            market.status.tradeDate ?? undefined,
            10000,
          ),
        }),
      );
    }
    if (p === "/api/state") return reply(200, view);
    if (p === "/api/settings")
      return reply(200, {
        indices: selected(),
        watch: db.getWatchlist(),
        retention: db.getRetentionStats(),
        calendarKeyConfigured: Boolean(process.env.HITHINK_FINANCE_API_KEY),
        monitor: {
          ...monitor,
          enabledCoreIndices: core(),
          enabledOptionalIndices: optional(),
        },
      });
    if (p === "/api/search")
      return reply(
        200,
        await scheduler.searchTickers(
          (url.searchParams.get("q") || "").trim().slice(0, 40),
        ),
      );
    if (p === "/api/dates") return reply(200, db.getRecordedBarDates());
    if (p === "/api/history") {
      const date = url.searchParams.get("date") || "";
      if (!db.getRecordedBarDates().includes(date))
        return reply(404, { error: "没有该日记录" });
      const recorded = db.getRecordedBarDates();
      const calendar = new Map(
        db.getTradingDays().map((x) => [x.date, x.isOpen]),
      );
      let prev = db.getSetting<string>("mobile.previous." + date);
      if (!prev) {
        const cursor = new Date(date + "T00:00:00Z");
        // 周末和日历明确关闭的日期可跳过。工作日记录缺失时保留空基线。
        for (let i = 0; i < 32; i++) {
          cursor.setUTCDate(cursor.getUTCDate() - 1);
          const d = cursor.toISOString().slice(0, 10);
          if (
            cursor.getUTCDay() === 0 ||
            cursor.getUTCDay() === 6 ||
            calendar.get(d) === false
          )
            continue;
          if (recorded.includes(d) || calendar.get(d) === true) prev = d;
          break;
        }
      }
      const series = (d: string) => {
        const [sh, sz] = MARKET_TOTAL_COMPONENTS.map((s) =>
          toAggregatorBars(db.getIntradayBars(s, d)),
        );
        return aggregateMarketTotalSeries(sh, sz).bars;
      };
      const todaySeries = series(date);
      let replayConfig = monitor;
      if (url.searchParams.has("params")) {
        try {
          replayConfig = sanitizeMonitorConfig(
            JSON.parse(url.searchParams.get("params")!),
            monitor,
          );
        } catch {
          return reply(400, { error: "回放参数无效" });
        }
      }
      const playback =
        url.searchParams.get("replay") === "1"
          ? await buildReplay(
              {
                database: db,
                tradeDate: date,
                ...rules(replayConfig),
                enabledCoreIndices: core(),
                enabledOptionalIndices: optional(),
              },
              prev,
              todaySeries.at(-1)?.minuteIndex ?? -1,
              () => res.destroyed,
            )
          : undefined;
      if (res.destroyed) return;
      return reply(200, {
        date,
        prev,
        ...playback,
        todaySeries,
        prevSeries: prev ? series(prev) : [],
        alerts: db.getAlertEvents(date),
      });
    }
    if (p === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "X-Accel-Buffering": "no",
      });
      res.write("retry: 3000\n\n");
      clients.add(res);
      if (view)
        res.write("event: market\ndata: " + JSON.stringify(view) + "\n\n");
      const timer = setInterval(() => res.write(": heartbeat\n\n"), 20000);
      res.on("close", () => {
        clearInterval(timer);
        clients.delete(res);
      });
      return;
    }
    const name = p === "/" ? "index.html" : p.slice(1);
    if (!assets.has(name)) return reply(404, { error: "未找到" });
    res.writeHead(200, {
      "Content-Type": mime[extname(name)] || "application/octet-stream",
    });
    res.end(readFileSync(join(root, name)));
  } catch {
    if (!res.headersSent) reply(500, { error: "服务暂时不可用" });
    else res.end();
  }
});
server.listen(
  Number(process.env.PORT || 8788),
  process.env.HOST || "127.0.0.1",
  () => {
    const addr = server.address();
    console.info(
      "VolPulse port=" + (typeof addr === "object" ? addr?.port : addr),
    );
  },
);
scheduler.start().catch(() => {
  console.error("采集器启动失败");
  process.exit(1);
});
function stop() {
  scheduler.stop();
  for (const client of clients) client.end();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
