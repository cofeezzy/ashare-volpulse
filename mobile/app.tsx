import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as echarts from "echarts/core";
import { LineChart, BarChart } from "echarts/charts";
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import {
  CORE_INDICES,
  OPTIONAL_INDICES,
  isExchangeFundSymbol,
} from "../src/shared/constants";
import type {
  MarketDashboardState,
  MarketTotalBarPoint,
  AlertEventRow,
  TickerSearchResult,
  WatchlistItemRow,
  SymbolEnergySnapshot,
} from "../src/shared/types";
import "./style.css";
echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
]);
type Series = Pick<
  MarketDashboardState["marketTotal"],
  "todaySeries" | "prevSeries"
>;
type Card = Omit<SymbolEnergySnapshot, "todaySeries" | "prevSeries"> & {
  price: number | null;
  changePct: number | null;
  barChange: boolean;
};
type State = {
  status: MarketDashboardState["status"];
  market: MarketDashboardState["marketTotal"];
  indices: Card[];
  watchlist: Card[];
  alerts: AlertEventRow[];
  ratios: (number | null)[];
};
type History = Series & {
  date: string;
  prev?: string;
  alerts: AlertEventRow[];
};
const tabs = ["市场", "指数", "自选", "异动", "复盘"];
const number = (n?: number | null, d = 2) =>
  n == null
    ? "—"
    : n.toLocaleString("zh-CN", {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      });
const amount = (n?: number | null) => number(n == null ? null : n / 1e8);
const percent = (n?: number | null) =>
  n == null ? "—" : (n > 0 ? "+" : "") + number(n) + "%";
const time = (ms?: number | null) =>
  ms
    ? new Date(ms).toLocaleTimeString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
      })
    : "—";
const sources: Record<string, string> = {
  tencent: "腾讯",
  sina: "新浪",
  eastmoney: "东方财富",
  hithink: "同花顺",
};
const phases: Record<string, string> = {
  MORNING_SESSION: "上午交易",
  AFTERNOON_SESSION: "下午交易",
  LUNCH_BREAK: "午间休市",
  POST_MARKET: "已收盘",
  CLOSED_DAY: "休市",
  OPEN_AUCTION: "集合竞价",
  PRE_MARKET: "盘前",
  AUCTION_GAP: "竞价结束",
};
async function api<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(
    "/api/" + url,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json", "x-volpulse": "1" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "请求失败");
  return data;
}
const axis = Array.from({ length: 240 }, (_, i) => {
  const t = i < 120 ? 571 + i : 781 + i - 120;
  return (
    Math.floor(t / 60)
      .toString()
      .padStart(2, "0") +
    ":" +
    String(t % 60).padStart(2, "0")
  );
});
function Charts({ series }: { series?: Series }) {
  const el = useRef<HTMLDivElement>(null),
    chart = useRef<echarts.EChartsType | null>(null);
  useEffect(() => {
    const c = echarts.init(el.current!);
    chart.current = c;
    const observer = new ResizeObserver(() => c.resize());
    observer.observe(el.current!);
    return () => {
      observer.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);
  useEffect(() => {
    const points = (
      bars: MarketTotalBarPoint[] | undefined,
      key: "cumTurnover" | "barTurnover",
    ) => {
      const map = new Map(bars?.map((b) => [b.minuteIndex, b[key]]));
      return axis.map((_, i) =>
        map.get(i) == null ? null : Number((map.get(i)! / 1e8).toFixed(2)),
      );
    };
    chart.current?.setOption({
      animation: false,
      color: ["#087767", "#b28243", "#75b7aa"],
      textStyle: { fontFamily: "sans-serif" },
      legend: { top: 4, data: ["当日累计", "昨日累计", "分钟增量"] },
      tooltip: { trigger: "axis", confine: true },
      axisPointer: { link: [{ xAxisIndex: "all" }] },
      grid: [
        { top: 48, left: 58, right: 15, height: "44%" },
        { top: "70%", left: 58, right: 15, height: "19%" },
      ],
      xAxis: [0, 1].map((gridIndex) => ({
        type: "category",
        gridIndex,
        data: axis,
        boundaryGap: false,
        axisLabel: { show: gridIndex === 1, interval: 59, hideOverlap: true },
      })),
      yAxis: [0, 1].map((gridIndex) => ({
        type: "value",
        gridIndex,
        splitNumber: 3,
        axisLabel: { fontSize: 10 },
        splitLine: { lineStyle: { color: "#e4e9e4" } },
      })),
      series: [
        {
          name: "当日累计",
          type: "line",
          symbol: "none",
          data: points(series?.todaySeries, "cumTurnover"),
        },
        {
          name: "昨日累计",
          type: "line",
          symbol: "none",
          lineStyle: { type: "dashed" },
          data: points(series?.prevSeries, "cumTurnover"),
        },
        {
          name: "分钟增量",
          type: "bar",
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: points(series?.todaySeries, "barTurnover"),
        },
      ],
    });
  }, [series]);
  return (
    <section>
      <h2>
        分时成交额 <small>亿元</small>
      </h2>
      <div className="chart" ref={el} />
    </section>
  );
}
function Alerts({ items }: { items: AlertEventRow[] }) {
  return (
    <section>
      <h2>异动记录</h2>
      {items.length ? (
        items.map((a) => (
          <article key={a.id}>
            <strong>
              {a.name} · {a.direction === "SURGE" ? "急放量" : "急缩量"}
            </strong>
            <small>
              {a.tradeDate} {time(a.createdAt)}
            </small>
            <p>
              边际量比 {number(a.windowMultiple)}×　斜率 {number(a.slope)}{" "}
              个百分点/分
            </p>
          </article>
        ))
      ) : (
        <p>暂无已记录的异动。</p>
      )}
    </section>
  );
}
function App() {
  const [tab, setTab] = useState(0),
    [state, setState] = useState<State | null>(null),
    [connected, setConnected] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [settings, setSettings] = useState<{
      indices: string[];
      watch: WatchlistItemRow[];
    }>({ indices: [], watch: [] }),
    [q, setQ] = useState(""),
    [results, setResults] = useState<TickerSearchResult[]>([]),
    [busy, setBusy] = useState(false);
  const [dates, setDates] = useState<string[]>([]),
    [date, setDate] = useState(""),
    [history, setHistory] = useState<History | null>(null);
  const fail = (e: unknown) => setError(String(e));
  const refresh = async () => setSettings(await api("settings"));
  useEffect(() => {
    refresh().catch(fail);
    const s = new EventSource("/api/events");
    s.onopen = () => setConnected(true);
    s.onerror = () => setConnected(false);
    s.addEventListener("market", (e) => setState(JSON.parse(e.data)));
    s.addEventListener("alert", (e) => setNotice(JSON.parse(e.data).message));
    return () => s.close();
  }, []);
  useEffect(() => {
    if (tab === 4)
      api<string[]>("dates")
        .then((ds) => {
          setDates(ds);
          setDate((d) => (ds.includes(d) ? d : ds[0] || ""));
        })
        .catch(fail);
  }, [tab, state?.status.tradeDate]);
  useEffect(() => {
    let active = true;
    setHistory(null);
    if (date)
      api<History>("history?date=" + date)
        .then((h) => {
          if (active) setHistory(h);
        })
        .catch(fail);
    return () => {
      active = false;
    };
  }, [date]);
  async function mutate(url: string, body: unknown) {
    setBusy(true);
    try {
      await api(url, body);
      await refresh();
      setError("");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  const m = state?.market,
    s = state?.status,
    metrics = m?.metrics;
  const cards = (list: Card[]) =>
    list.map((x) => (
      <article key={x.symbol}>
        <div className="line">
          <strong>{x.name}</strong>
          <b className={(x.changePct ?? 0) > 0 ? "up" : "down"}>
            {number(x.price, isExchangeFundSymbol(x.symbol) ? 3 : 2)}　
            {percent(x.changePct)}
          </b>
        </div>
        <small>
          {x.symbol}　{x.scopeDetail || x.scope}{" "}
          {x.barChange ? "· 较上一交易日收盘价" : ""}
        </small>
        <div className="stats">
          <span>
            成交额
            <b>{amount(x.metrics?.todayCumTurnover ?? x.quote?.turnover)} 亿</b>
          </span>
          <span>
            同期变化<b>{percent(x.metrics?.cumRatioPct)}</b>
          </span>
          <span>
            边际量比<b>{number(x.metrics?.windowMultiple)}×</b>
          </span>
        </div>
        {x.degraded && <small>数据降级 · {x.degradedReason}</small>}
        {state?.alerts.find(
          (a) => a.symbol === x.symbol && a.tradeDate === s?.tradeDate,
        ) && (
          <small>
            最近异动 ·{" "}
            {
              state.alerts.find(
                (a) => a.symbol === x.symbol && a.tradeDate === s?.tradeDate,
              )?.message
            }
          </small>
        )}
      </article>
    ));
  return (
    <>
      <header>
        <span className="logomark" aria-hidden="true">
          ▥
        </span>
        <strong>量脉</strong>
        <span>A股量能</span>
        <small>{s?.tradeDate || "连接中"}</small>
      </header>
      <nav>
        {tabs.map((t, i) => (
          <button
            key={t}
            aria-current={tab === i ? "page" : undefined}
            onClick={() => setTab(i)}
          >
            {t}
          </button>
        ))}
      </nav>
      {!connected && (
        <aside role="status">正在连接采集服务，等待最新状态…</aside>
      )}
      {error && (
        <aside role="alert" onClick={() => setError("")}>
          {error}　×
        </aside>
      )}
      {notice && (
        <aside role="alert">
          <button onClick={() => setNotice("")}>关闭</button>
          {notice}
        </aside>
      )}
      {tab === 0 && (
        <>
          <div className="hero">
            <div className="line">
              <span>沪深两市累计成交额</span>
              <small>{phases[s?.phase || ""] || "等待采集"}</small>
            </div>
            <div className="total">
              {amount(m?.cumTurnover)} <em>亿元</em>
            </div>
            <p>
              较昨日同期　<strong>{percent(metrics?.cumRatioPct)}</strong>
            </p>
            <div className="pair">
              <span>
                昨日同期（亿）<b>{amount(metrics?.prevAlignedCumTurnover)}</b>
              </span>
              <span>
                全天预测（亿）<b>{amount(metrics?.predictedFullDayTurnover)}</b>
              </span>
            </div>
          </div>
          <section>
            <h2>边际量比</h2>
            <div className="stats">
              {[3, 5, 10].map((w, i) => (
                <span key={w}>
                  近 {w} 分钟<b>{number(state?.ratios[i])}×</b>
                </span>
              ))}
            </div>
          </section>
          <Charts series={m} />
          <section>
            <h2>行情状态</h2>
            <p>
              {s?.mode === "LIVE" ? "实时采集" : "最近交易时段"} ·{" "}
              {s?.stale
                ? "行情延迟"
                : s?.degraded
                  ? "降级运行"
                  : s
                    ? "正常"
                    : "等待数据"}
            </p>
            <small>
              快照 {sources[s?.activeSnapshotProvider || ""] || "—"}　分时{" "}
              {sources[s?.activeIntradayProvider || ""] || "—"}　请求耗时{" "}
              {s?.lastLatencyMs ?? "—"} ms
            </small>
            <p>
              最新分时{" "}
              {m?.todaySeries.length
                ? axis[m.todaySeries[m.todaySeries.length - 1].minuteIndex]
                : "—"}
              （北京时间） · 昨日基线 {m?.prevTradeDate || "—"}
              {s?.lastUpdatedAt ? " · 采集更新 " + time(s.lastUpdatedAt) : ""}
            </p>
            <small>
              {s?.calendarDegraded ? "交易日历采用公开行情推断。" : ""}
              {[...(s?.degradedReasons || []), m?.degradedReason]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </section>
        </>
      )}
      {tab === 1 && (
        <section>
          <h2>指数量能</h2>
          <details>
            <summary>管理展示指数</summary>
            {[...CORE_INDICES, ...OPTIONAL_INDICES].map((i) => (
              <label key={i.symbol}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={settings.indices.includes(i.symbol)}
                  onChange={(e) =>
                    mutate("indices", {
                      symbols: e.target.checked
                        ? [...settings.indices, i.symbol]
                        : settings.indices.filter((s) => s !== i.symbol),
                    })
                  }
                />
                {i.name}
              </label>
            ))}
          </details>
          {cards(state?.indices || [])}
        </section>
      )}
      {tab === 2 && (
        <section>
          <h2>自选监控</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const hits = await api<TickerSearchResult[]>(
                  "search?q=" + encodeURIComponent(q),
                );
                setResults(hits);
                setError(hits.length ? "" : "未找到匹配标的");
              } catch (err) {
                fail(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              aria-label="搜索标的"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="名称或代码，例如 510300"
            />
            <button disabled={busy || !q.trim()}>搜索</button>
          </form>
          {results.map((x) => (
            <p key={x.symbol}>
              {x.name}　{x.symbol}{" "}
              <button disabled={busy} onClick={() => mutate("watch", x)}>
                加入
              </button>
            </p>
          ))}
          {cards(state?.watchlist || [])}
          {settings.watch.map((x) => (
            <p key={x.symbol}>
              {x.name}{" "}
              <button
                disabled={busy}
                onClick={() =>
                  mutate("watch", { symbol: x.symbol, remove: true })
                }
              >
                移除
              </button>
            </p>
          ))}
        </section>
      )}
      {tab === 3 && <Alerts items={state?.alerts || []} />}
      {tab === 4 && (
        <>
          <section>
            <h2>历史复盘</h2>
            {dates.length ? (
              <select
                aria-label="交易日"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              >
                {dates.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            ) : (
              <p>尚无已录制交易日。</p>
            )}
            <p>对比交易日　{history?.prev || "—"}</p>
          </section>
          <Charts series={history ?? undefined} />
          <Alerts items={history?.alerts || []} />
        </>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
