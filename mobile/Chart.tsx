import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, CustomChart, LineChart, ScatterChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  AxisPointerComponent,
  TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EnergyChartDataset } from "../src/shared/chartData";
import { buildEnergyChartOption } from "../src/renderer/src/detail/chartOption";
echarts.use([
  BarChart,
  CustomChart,
  LineChart,
  ScatterChart,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  AxisPointerComponent,
  TooltipComponent,
  CanvasRenderer,
]);
export function Chart({
  data,
  step,
}: {
  data?: EnergyChartDataset;
  step?: number;
}) {
  const el = useRef<HTMLDivElement>(null),
    instance = useRef<echarts.EChartsType | null>(null);
  useEffect(() => {
    const c = echarts.init(el.current!);
    instance.current = c;
    const observer = new ResizeObserver(() => c.resize());
    observer.observe(el.current!);
    return () => {
      observer.disconnect();
      c.dispose();
      instance.current = null;
    };
  }, []);
  useEffect(() => {
    if (!data) {
      instance.current?.clear();
      return;
    }
    const visible = { ...data };
    if (step !== undefined) {
      for (const k of [
        "todayCum",
        "todayBar",
        "priceSeries",
        "marginalDevSeries",
        "slopeSeries",
      ] as const)
        visible[k] = data[k].map((v, i) => (i <= step ? v : null));
      visible.alertMarkers = data.alertMarkers.filter(
        (a) => a.slotIndex <= step,
      );
    }
    const option = buildEnergyChartOption(visible);
    Object.assign(option.tooltip ?? {}, { confine: true });
    // 窄屏用可滚动图例，给上下两块图保留相同的绘图宽度。
    Object.assign(option.legend ?? {}, {
      type: "scroll",
      right: 8,
      pageTextStyle: { color: "#cad1d8" },
    });
    instance.current?.setOption(option, { replaceMerge: ["series"] });
  }, [data, step]);
  return (
    <section className="energy-panel">
      <h2>
        {data?.name ?? "分时能量"} <small>{data?.symbol}</small>
      </h2>
      <div className="energy-chart" ref={el} />
      {data && !data.hasData && (
        <p>{data.degradedReason ?? "暂无已录制分时"}</p>
      )}
    </section>
  );
}
export function SymbolPicker({
  items,
  value,
  onChange,
}: {
  items: { symbol: string; name: string }[];
  value: string;
  onChange: (s: string) => void;
}) {
  return (
    <div className="symbol-picker" aria-label="图表标的">
      {items.map((x) => (
        <button
          type="button"
          key={x.symbol}
          aria-pressed={x.symbol === value}
          onClick={() => onChange(x.symbol)}
        >
          {x.name}
        </button>
      ))}
    </div>
  );
}
