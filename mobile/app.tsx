import { Chart, SymbolPicker } from "./Chart";
import type { EnergyChartDataset } from "../src/shared/chartData";
import { RuleForm } from "./Settings";
import type { MonitorConfig } from "../src/shared/types";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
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
import type { ReplayFrame } from "./replay";
import {
  REPLAY_SPEED_MULTIPLIERS,
  DEFAULT_REPLAY_SPEED,
  REPLAY_BASE_STEP_MS,
} from "../src/shared/constants";
import type { VolumeStateType, AlertEventInput } from "../src/shared/types";
import { playAlertSound } from "../src/renderer/src/audio/alertSound";
import "./style.css";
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
  frames: ReplayFrame[];
  charts: Record<string, EnergyChartDataset>;
  date: string;
  prev?: string;
  alerts: AlertEventRow[];
};
const tabs = ["市场", "指数", "自选", "异动", "回放", "设置"];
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
const volumeLabels: Record<VolumeStateType, string> = {
  EXPANDING: "放量",
  SHRINKING: "缩量",
  FLAT: "平量",
  UNAVAILABLE: "暂无同期判定",
};
function VolumeBadge({ value }: { value?: VolumeStateType }) {
  const code = value ?? "UNAVAILABLE";
  return <strong className={"volume " + code}>{volumeLabels[code]}</strong>;
}
function Alerts({
  items,
  title = "异动记录",
  markRead,
}: {
  items: AlertEventRow[];
  title?: string;
  markRead?: (id?: number) => void;
}) {
  const [filter, setFilter] = useState("ALL"),
    [unread, setUnread] = useState(false);
  const filtered = items.filter(
    (a) =>
      (filter === "ALL" || a.direction === filter) && (!unread || !a.isRead),
  );
  return (
    <section>
      <h2>{title}</h2>
      <div className="controls">
        <select
          aria-label={title + "方向"}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="ALL">全部方向</option>
          <option value="SURGE">急放量</option>
          <option value="SHRINK">急缩量</option>
        </select>
        {markRead && (
          <>
            <label>
              <input
                type="checkbox"
                checked={unread}
                onChange={(e) => setUnread(e.target.checked)}
              />
              仅看未读
            </label>
            <button onClick={() => markRead()}>全部已读</button>
          </>
        )}
      </div>
      {filtered.length ? (
        filtered.map((a) => (
          <article key={a.id}>
            <strong>
              {a.name} · {a.direction === "SURGE" ? "急放量" : "急缩量"}
            </strong>
            <small>
              {a.tradeDate} {time(a.createdAt)}{" "}
              {markRead && !a.isRead && (
                <button onClick={() => markRead(a.id)}>标为已读</button>
              )}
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
function Player({ history }: { history: History }) {
  const [replaySymbol, setReplaySymbol] = useState("MARKET_TOTAL");
  const end = history.frames.length - 1;
  const [step, setStep] = useState(end),
    [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState<number>(DEFAULT_REPLAY_SPEED);
  useEffect(() => {
    if (!playing) return;
    if (step >= end) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(
      () => setStep(step + 1),
      REPLAY_BASE_STEP_MS / speed,
    );
    return () => clearTimeout(timer);
  }, [playing, step, end, speed]);
  function seek(next: number) {
    setPlaying(false);
    setStep(Math.max(0, Math.min(end, next)));
  }
  const f = history.frames[step];
  if (!f) return <p>该日暂无可回放的分时。</p>;
  const current = f.symbols.find((x) => x.symbol === replaySymbol) ?? f.market;
  const replayData = history.charts[current.symbol];
  const alerts = history.frames
    .slice(0, step + 1)
    .flatMap((frame) => frame.alerts)
    .reverse();
  return (
    <>
      <section className="player">
        <div className="line">
          <h2>分时回放</h2>
          <strong data-testid="replay-time">
            {f.minuteIndex === null ? "09:25" : axis[f.minuteIndex]}
          </strong>
        </div>
        <div className="controls">
          <button
            disabled={end === 0}
            onClick={() => {
              if (step === end) setStep(0);
              setPlaying(!playing);
            }}
          >
            {playing ? "暂停" : step === end ? "从头播放" : "播放"}
          </button>
          <button disabled={step === 0} onClick={() => seek(step - 1)}>
            上一帧
          </button>
          <button disabled={step >= end} onClick={() => seek(step + 1)}>
            下一帧
          </button>
          <select
            aria-label="回放速度"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            {REPLAY_SPEED_MULTIPLIERS.map((x) => (
              <option key={x} value={x}>
                {x}×
              </option>
            ))}
          </select>
        </div>
        <input
          aria-label="回放进度"
          type="range"
          min="0"
          max={end}
          value={step}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <div className="line">
          <SymbolPicker
            items={[f.market, ...f.symbols]}
            value={current.symbol}
            onChange={setReplaySymbol}
          />
          <strong>{current.name}</strong>
          <VolumeBadge value={current.metrics?.volumeState} />
        </div>
        <div className="stats">
          <span>
            累计成交额<b>{amount(current.turnover)} 亿</b>
          </span>
          <span>
            同期变化<b>{percent(current.metrics?.cumRatioPct)}</b>
          </span>
          <span>
            边际量比<b>{number(current.metrics?.windowMultiple)}×</b>
          </span>
        </div>
        <p>
          昨日同期 {amount(current.metrics?.prevAlignedCumTurnover)}{" "}
          亿　全天预测 {amount(current.metrics?.predictedFullDayTurnover)} 亿
        </p>
        {f.alerts.map((a) => (
          <p className="frame-alert" key={a.id}>
            {a.message}
          </p>
        ))}
        <details>
          <summary>本帧指数与自选</summary>
          {f.symbols.map((x) => (
            <article key={x.symbol}>
              <div className="line">
                <strong>{x.name}</strong>
                <VolumeBadge value={x.metrics?.volumeState} />
              </div>
              <small>
                累计 {amount(x.turnover)} 亿　同期{" "}
                {percent(x.metrics?.cumRatioPct)}
              </small>
            </article>
          ))}
        </details>
      </section>
      <Chart data={replayData} step={step} />
      <Alerts items={alerts} title="回放推演异动" />
      <details>
        <summary>当日实盘记录</summary>
        <Alerts items={history.alerts} />
      </details>
    </>
  );
}
function App() {
  const [tab, setTab] = useState(0),
    [state, setState] = useState<State | null>(null),
    [connected, setConnected] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [settings, setSettings] = useState<{
      calendarKeyConfigured?: boolean;
      retention?: { distinctBarDatesCount: number; intradayBarsCount: number };
      monitor?: MonitorConfig;
      indices: string[];
      watch: WatchlistItemRow[];
    }>({ indices: [], watch: [] }),
    [q, setQ] = useState(""),
    [results, setResults] = useState<TickerSearchResult[]>([]),
    [busy, setBusy] = useState(false);
  const [dates, setDates] = useState<string[]>([]),
    [date, setDate] = useState(""),
    [history, setHistory] = useState<History | null>(null);
  const [trial, setTrial] = useState<Partial<MonitorConfig> | null>(null);
  const [sound, setSound] = useState(false);
  const audioEnabled = useRef(false);
  async function toggleSound() {
    if (audioEnabled.current) {
      audioEnabled.current = false;
      setSound(false);
      return;
    }
    const ready = await playAlertSound("SURGE", false);
    audioEnabled.current = ready;
    setSound(ready);
    if (!ready) setError("浏览器未允许播放声音，文字提醒仍可用。");
  }
  const fail = (e: unknown) => setError(String(e));
  const refresh = async () => setSettings(await api("settings"));
  useEffect(() => {
    refresh().catch(fail);
    const s = new EventSource("/api/events");
    s.onopen = () => setConnected(true);
    s.onerror = () => setConnected(false);
    let last: { date: string | null; volume: VolumeStateType } | null = null;
    s.addEventListener("market", (e) => {
      const current: State = JSON.parse(e.data);
      const volume = current.market.metrics?.volumeState;
      if (
        current.status.mode === "LIVE" &&
        !current.status.stale &&
        !current.market.degraded &&
        volume &&
        volume !== "UNAVAILABLE"
      ) {
        if (
          last &&
          last.date === current.status.tradeDate &&
          last.volume !== volume &&
          volume !== "FLAT"
        )
          setNotice(
            "沪深两市转为" +
              volumeLabels[volume] +
              "，较昨日同期 " +
              percent(current.market.metrics?.cumRatioPct),
          );
        last = { date: current.status.tradeDate, volume };
      } else last = null;
      setState(current);
    });
    s.addEventListener("alert", (e) => {
      const alert: AlertEventInput = JSON.parse(e.data);
      setNotice(alert.message);
      if (audioEnabled.current) void playAlertSound(alert.direction, false);
    });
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
    if (date && tab === 4)
      api<History>(
        "history?replay=1&date=" +
          date +
          (trial ? "&params=" + encodeURIComponent(JSON.stringify(trial)) : ""),
      )
        .then((h) => {
          if (active) setHistory(h);
        })
        .catch(fail);
    return () => {
      active = false;
    };
  }, [date, tab, trial]);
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
  async function saveRules(path: string, body: unknown) {
    await api(path, body);
    await refresh();
  }
  const [picked, setPicked] = useState("MARKET_TOTAL"),
    [dataset, setDataset] = useState<EnergyChartDataset>();
  const selectable = [
    { symbol: "MARKET_TOTAL", name: "沪深两市" },
    ...new Map(
      [...(state?.indices ?? []), ...(state?.watchlist ?? [])].map((x) => [
        x.symbol,
        x,
      ]),
    ).values(),
  ];
  const symbol = selectable.some((x) => x.symbol === picked)
    ? picked
    : "MARKET_TOTAL";
  const [chartError, setChartError] = useState("");
  useEffect(() => {
    let active = true;
    if (state && tab === 0) {
      api<EnergyChartDataset>("chart?symbol=" + encodeURIComponent(symbol))
        .then((d) => {
          if (active) {
            setDataset(d);
            setChartError("");
          }
        })
        .catch((e) => {
          if (active) {
            setDataset(undefined);
            setChartError(String(e));
          }
        });
    }
    return () => {
      active = false;
    };
  }, [state, symbol, tab]);
  function openChart(symbol: string) {
    setPicked(symbol);
    setTab(0);
    window.scrollTo(0, 0);
  }
  const chosen = [...(state?.indices ?? []), ...(state?.watchlist ?? [])].find(
    (x) => x.symbol === symbol,
  );
  const m = state?.market,
    s = state?.status,
    metrics = chosen ? chosen.metrics : m?.metrics;
  const indexControls = (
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
  );
  const cards = (list: Card[]) =>
    list.map((x) => (
      <article key={x.symbol}>
        <div className="line">
          <strong>
            <button className="symbol-link" onClick={() => openChart(x.symbol)}>
              {x.name} · 分时图
            </button>{" "}
            <VolumeBadge value={x.metrics?.volumeState} />
          </strong>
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
        <aside className="live-alert" role="alert">
          <button onClick={() => setNotice("")}>关闭</button>
          {notice}
        </aside>
      )}
      {tab === 0 && (
        <>
          <SymbolPicker
            items={selectable}
            value={symbol}
            onChange={setPicked}
          />
          <div className="hero">
            <div className="line">
              <span>{chosen ? chosen.name : "沪深两市"}累计成交额</span>
              <small>{phases[s?.phase || ""] || "等待采集"}</small>
            </div>
            <div className="total">
              {amount(
                chosen
                  ? (chosen.metrics?.todayCumTurnover ?? chosen.quote?.turnover)
                  : m?.cumTurnover,
              )}{" "}
              <em>亿元</em>
            </div>
            <p>
              <VolumeBadge value={metrics?.volumeState} /> 较昨日同期　
              <strong>{percent(metrics?.cumRatioPct)}</strong>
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
          {!chosen && (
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
          )}
          <section>
            <div className="line">
              <h2>分时指标</h2>
              <button disabled={busy} onClick={() => mutate("refresh", {})}>
                立即刷新
              </button>
            </div>
            <div className="stats">
              <span>
                同期差额<b>{amount(metrics?.cumDiff)} 亿</b>
              </span>
              <span>
                {metrics?.slopeWindow ?? settings.monitor?.slopeWindow ?? 5}{" "}
                分钟斜率<b>{number(metrics?.slope)}%/分</b>
              </span>
              <span>
                边际量比<b>{number(metrics?.windowMultiple)}×</b>
              </span>
            </div>
            <small>
              09:25 竞价成交额　
              {amount(chosen ? chosen.auctionTurnover : m?.auctionTurnover)} 亿
            </small>
          </section>
          {chartError && <aside>{chartError}</aside>}
          <Chart
            data={
              dataset?.symbol === symbol && dataset?.tradeDate === s?.tradeDate
                ? dataset
                : undefined
            }
          />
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
          {indexControls}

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
          {settings.watch.map((x, i) => (
            <div key={x.symbol} className="watch-actions">
              <strong>{x.name}</strong>
              <button
                disabled={busy || i === 0}
                onClick={() => {
                  const symbols = settings.watch.map((w) => w.symbol);
                  [symbols[i - 1], symbols[i]] = [symbols[i], symbols[i - 1]];
                  void mutate("watch-order", { symbols });
                }}
              >
                上移
              </button>{" "}
              <button
                disabled={busy}
                onClick={() =>
                  mutate("watch", { symbol: x.symbol, remove: true })
                }
              >
                移除
              </button>
              <details>
                <summary>标的提醒设置</summary>
                {settings.monitor && (
                  <RuleForm
                    config={settings.monitor}
                    item={x}
                    save={saveRules}
                  />
                )}
              </details>
            </div>
          ))}
        </section>
      )}
      {tab === 3 && (
        <>
          <section>
            <h2>盘中提醒</h2>
            <p>
              累计成交额较昨日同期达到 +
              {settings.monitor?.expandThresholdPct ?? 5}% 判为放量，达到{" "}
              {settings.monitor?.shrinkThresholdPct ?? -5}%
              判为缩量。急放量和急缩量由边际量比与斜率共同触发。
            </p>
            <button aria-pressed={sound} onClick={toggleSound}>
              {sound ? "关闭提示音" : "开启并试听提示音"}
            </button>
          </section>
          <Alerts
            items={state?.alerts || []}
            markRead={(id) => {
              void api("read", id ? { id } : { all: true }).catch(fail);
            }}
          />
        </>
      )}
      {tab === 5 && (
        <section>
          <h2>监控设置</h2>
          {indexControls}
          {settings.monitor && (
            <RuleForm config={settings.monitor} save={saveRules} />
          )}
          <h2>服务状态</h2>
          <p>
            同花顺日历 API Key　
            {settings.calendarKeyConfigured ? "已配置" : "未配置"}
          </p>
          <small>由服务器环境变量 HITHINK_FINANCE_API_KEY 管理。</small>
          <p>
            SQLite 已录制 {settings.retention?.distinctBarDatesCount ?? "—"}{" "}
            个交易日，{settings.retention?.intradayBarsCount ?? "—"} 条分时。
          </p>
        </section>
      )}
      {tab === 4 && (
        <>
          <section>
            <h2>历史回放</h2>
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
            {settings.monitor && (
              <details>
                <summary>回放试调参数</summary>
                <RuleForm
                  key={JSON.stringify(trial)}
                  config={{ ...settings.monitor, ...trial }}
                  replay
                  save={async (_, v) => setTrial(v as Partial<MonitorConfig>)}
                />
                {trial && (
                  <div className="controls">
                    <button onClick={() => setTrial(null)}>恢复实盘参数</button>
                    <button
                      onClick={async () => {
                        try {
                          await saveRules("monitor", trial);
                          setTrial(null);
                          setNotice("回放参数已应用到实盘");
                        } catch (e) {
                          fail(e);
                        }
                      }}
                    >
                      应用到实盘
                    </button>
                  </div>
                )}
              </details>
            )}
          </section>
          {history && history.date === date ? (
            <Player key={date} history={history} />
          ) : date ? (
            <p role="status">正在加载录制分时…</p>
          ) : null}
        </>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
