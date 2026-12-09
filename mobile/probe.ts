import assert from "node:assert/strict";
import {
  TencentProvider,
  SinaProvider,
  EastmoneyProvider,
} from "../src/main/providers";
import {
  aggregateMarketTotalSeries,
  evaluateEnergy,
  buildPredictionProfile,
} from "../src/core";
import { MARKET_TOTAL_COMPONENTS as codes } from "../src/shared/constants";
import { toAggregatorBars } from "../src/shared/seriesGuards";
const tx = new TencentProvider();
for (const provider of [tx, new SinaProvider()]) {
  try {
    const map = await provider.fetchBatchSnapshots(codes);
    for (const code of codes)
      assert.ok(Number.isFinite(map.get(code)?.turnover), "缺少两市成交额");
    console.log(
      provider.constructor.name,
      codes.map((s) => {
        const q = map.get(s);
        return {
          symbol: s,
          date: q?.tradeDate,
          time: q?.timestampMs,
          yuan: q?.turnover,
        };
      }),
    );
  } catch {
    console.warn(provider.constructor.name, "快照不可用");
    process.exitCode = 1;
  }
}
for (const provider of [tx, new EastmoneyProvider()]) {
  try {
    const [sh, sz] = await Promise.all(
      codes.map((s) => provider.fetchIntradayMinutes(s, 5)),
    );
    const days = sh
      .flatMap((a) => {
        const b = sz.find((x) => x.tradeDate === a.tradeDate);
        return b
          ? [
              {
                date: a.tradeDate,
                bars: aggregateMarketTotalSeries(
                  toAggregatorBars(a.bars),
                  toAggregatorBars(b.bars),
                ).bars,
              },
            ]
          : [];
      })
      .sort((a, b) => b.date.localeCompare(a.date));
    const [today, previous] = days;
    assert.equal(previous.bars.length, 240);
    const bar = today.bars[Math.min(59, today.bars.length - 1)];
    const metrics = evaluateEnergy({
      minuteIndex: bar.minuteIndex,
      todaySeries: today.bars,
      prevSeries: previous.bars,
      prevFullDayTurnover: previous.bars.at(-1)?.cumTurnover,
      predictionProfile: buildPredictionProfile(days.slice(1)),
    });
    assert.equal(bar.cumTurnover, bar.shCumTurnover + bar.szCumTurnover);
    assert.equal(
      metrics.prevAlignedCumTurnover,
      previous.bars.find((b) => b.minuteIndex === bar.minuteIndex)?.cumTurnover,
    );
    const samples = days.slice(1).filter((d) => d.bars.length === 240);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const full = mean(samples.map((d) => d.bars[239].cumTurnover));
    const share = mean(
      samples.map(
        (d) => d.bars[bar.minuteIndex].cumTurnover / d.bars[239].cumTurnover,
      ),
    );
    const weight = share / (share + 0.12);
    const projected =
      bar.cumTurnover +
      full *
        (1 - share) *
        ((weight * bar.cumTurnover) / (share * full) + 1 - weight);
    assert.ok(
      Math.abs((metrics.predictedFullDayTurnover ?? NaN) - projected) < 0.02,
      "独立复算全天预测误差超过两分钱",
    );
    const last = today.bars.at(-1)!;
    if (last.minuteIndex === 239)
      assert.equal(
        evaluateEnergy({
          minuteIndex: 239,
          todaySeries: today.bars,
          prevSeries: previous.bars,
          prevFullDayTurnover: previous.bars.at(-1)?.cumTurnover,
        }).predictedFullDayTurnover,
        last.cumTurnover,
      );
    console.log(
      JSON.stringify({
        provider: provider.constructor.name,
        date: today.date,
        previous: previous.date,
        minutes: today.bars.length,
        ...bar,
        previousYuan: metrics.prevAlignedCumTurnover,
        predictedYuan: metrics.predictedFullDayTurnover,
        lastYuan: last.cumTurnover,
      }),
    );
  } catch (error) {
    console.error(provider.constructor.name, "分时核验失败", String(error));
    process.exitCode = 1;
  }
}
