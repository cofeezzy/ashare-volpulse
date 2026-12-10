import {
  buildEnergyChartDataset,
  type EnergyChartDataset,
} from "../src/shared/chartData";
import { setImmediate } from "node:timers/promises";
import {
  DayReplayEngine,
  type DayReplayEngineOptions,
} from "../src/main/replay/dayReplayEngine";
import type {
  AlertEventRow,
  SymbolEnergyMetricsView,
} from "../src/shared/types";

type ReplayReading = {
  symbol: string;
  name: string;
  turnover: number | null;
  metrics: SymbolEnergyMetricsView | null;
};
export type ReplayFrame = {
  minuteIndex: number | null;
  market: ReplayReading;
  symbols: ReplayReading[];
  alerts: AlertEventRow[];
};
export async function buildReplay(
  options: DayReplayEngineOptions,
  baseline: string | null,
  lastIndex: number,
  cancelled: () => boolean,
) {
  const engine = new DayReplayEngine(options);
  const frames: ReplayFrame[] = [];
  const matched = baseline !== null && baseline === engine.getPrevTradeDate();
  for (let step = 0; step <= lastIndex + 1; step++) {
    if (cancelled()) break;
    const frame = engine.stepNext();
    if (!frame) break;
    const market = frame.state.marketTotal;
    frames.push({
      minuteIndex: frame.minuteIndex,
      market: {
        symbol: market.symbol,
        name: market.name,
        turnover: market.cumTurnover,
        metrics: matched ? market.metrics : null,
      },
      symbols: [...frame.state.indices, ...frame.state.watchlist].map((s) => ({
        symbol: s.symbol,
        name: s.name,
        turnover:
          frame.minuteIndex === null
            ? s.auctionTurnover
            : s.todaySeries.at(-1)?.minuteIndex === frame.minuteIndex
              ? (s.todaySeries.at(-1)?.cumTurnover ?? null)
              : null,
        metrics: matched ? s.metrics : null,
      })),
      alerts: matched ? frame.triggeredAlerts : [],
    });
    if (step % 8 === 7) await setImmediate();
  }
  const market = engine.getLatestState();
  const charts: Record<string, EnergyChartDataset> = {};
  if (market) {
    const alerts = frames.flatMap((f) => f.alerts);
    for (const item of [
      market.marketTotal,
      ...market.indices,
      ...market.watchlist,
    ]) {
      const data = buildEnergyChartDataset({
        market,
        symbol: item.symbol,
        alerts,
      });
      if (!matched) {
        for (const series of [
          data.prevBar,
          data.prevCum,
          data.marginalDevSeries,
          data.slopeSeries,
        ])
          series.fill(null);
        data.prevAuctionTurnover = null;
        data.prevTradeDate = baseline;
      }
      charts[item.symbol] = data;
    }
  }
  return { frames, charts };
}
