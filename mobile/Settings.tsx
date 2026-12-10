import { useState } from "react";
import type {
  MonitorConfig,
  WatchlistItemRow,
  WatchlistThresholdOverride,
} from "../src/shared/types";
type RuleKey =
  | "surgeSlopeThreshold"
  | "shrinkSlopeThreshold"
  | "surgeMultipleThreshold"
  | "shrinkMultipleThreshold"
  | "cooldownMinutes";
type Field = [
  RuleKey | "pollingIntervalSec" | "expandThresholdPct" | "shrinkThresholdPct",
  string,
  number,
  number,
  number,
];
const general: Field[] = [
  ["pollingIntervalSec", "采集间隔（秒）", 3, 15, 1],
  ["expandThresholdPct", "同期放量阈值（%）", 0.5, 100, 0.1],
  ["shrinkThresholdPct", "同期缩量阈值（%）", -100, -0.5, 0.1],
];
const rules: Field[] = [
  ["surgeSlopeThreshold", "急放斜率（百分点/分）", 0.1, 50, 0.01],
  ["surgeMultipleThreshold", "急放边际量比（倍）", 1.05, 20, 0.01],
  ["shrinkSlopeThreshold", "急缩斜率（百分点/分）", -50, -0.1, 0.01],
  ["shrinkMultipleThreshold", "急缩边际量比（倍）", 0.05, 0.95, 0.01],
  ["cooldownMinutes", "同方向冷却（分钟）", 1, 120, 1],
];
export function RuleForm({
  config,
  item,
  save,
  replay = false,
}: {
  config: MonitorConfig;
  item?: WatchlistItemRow;
  replay?: boolean;
  save: (path: string, body: unknown) => Promise<void>;
}) {
  const [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const overrides: WatchlistThresholdOverride = JSON.parse(
    item?.customThresholdsJson || "{}",
  );
  const fields = item
    ? rules
    : [
        ...general.filter(([key]) => !replay || key !== "pollingIntervalSec"),
        ...rules,
      ];
  return (
    <form
      className="rule-form"
      onChange={() => setStatus("")}
      onSubmit={async (e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        const patch: Record<string, number | string | boolean> = {};
        for (const [key] of fields) {
          const raw = values.get(key);
          if (raw !== null && raw !== "") patch[key] = Number(raw);
        }
        if (values.get("window"))
          patch.slopeWindow = Number(values.get("window"));
        if (values.get("match")) patch.matchMode = String(values.get("match"));
        const enabled = values.has("enabled");
        setBusy(true);
        try {
          await save(
            item ? "watch-rule" : "monitor",
            item
              ? {
                  symbol: item.symbol,
                  alertEnabled: enabled,
                  customThresholds: Object.keys(patch).length ? patch : null,
                }
              : { ...patch, alertsEnabled: enabled },
          );
          setStatus("已保存");
        } catch (e) {
          setStatus(String(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        <input
          name="enabled"
          type="checkbox"
          defaultChecked={item ? item.alertEnabled : config.alertsEnabled}
        />
        启用{item ? "该标的" : "全局"}急放／急缩提醒
      </label>
      {item && <small>留空的参数跟随全局设置。</small>}
      {fields.map(([key, label, min, max, step]) => (
        <label key={key}>
          {label}
          <input
            type="number"
            name={key}
            min={min}
            max={max}
            step={step}
            required={!item}
            defaultValue={
              item ? (overrides[key as RuleKey] ?? "") : config[key]
            }
            placeholder={String(config[key])}
          />
        </label>
      ))}
      <label>
        滚动窗口
        <select
          name="window"
          defaultValue={
            item ? (overrides.slopeWindow ?? "") : config.slopeWindow
          }
        >
          {item && <option value="">跟随全局</option>}
          {[3, 5, 10].map((w) => (
            <option key={w} value={w}>
              {w} 分钟
            </option>
          ))}
        </select>
      </label>
      <label>
        异动触发条件
        <select
          name="match"
          defaultValue={item ? (overrides.matchMode ?? "") : config.matchMode}
        >
          {item && <option value="">跟随全局</option>}
          <option value="AND">斜率和量比同时满足</option>
          <option value="OR">斜率或量比满足其一</option>
        </select>
      </label>
      <div>
        <button disabled={busy}>{replay ? "重新推演" : "保存设置"}</button>{" "}
        <span role="status">{status}</span>
      </div>
    </form>
  );
}
