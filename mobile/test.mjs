import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
test("认证覆盖页面、配置和 SSE，自选与指数在重新启动后保留", async () => {
  const dir = await mkdtemp(join(tmpdir(), "volpulse-test-"));
  const password = randomBytes(20).toString("hex");
  const headers = {
    authorization:
      "Basic " + Buffer.from("volpulse:" + password).toString("base64"),
  };
  let child;
  async function start() {
    child = spawn(process.execPath, ["dist/server.mjs"], {
      env: {
        ...process.env,
        ACCESS_PASSWORD: password,
        DATA_DIR: dir,
        PORT: "0",
        HOST: "127.0.0.1",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [msg] = await once(child.stdout, "data", {
      signal: AbortSignal.timeout(10000),
    });
    return "http://127.0.0.1:" + String(msg).match(/port=(\d+)/)[1];
  }
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
  try {
    let base = await start();
    for (const path of [
      "/",
      "/api/state",
      "/api/events",
      "/api/settings",
      "/.env",
    ])
      assert.equal((await fetch(base + path)).status, 401);
    assert.equal((await fetch(base + "/healthz")).status, 200);
    assert.equal((await fetch(base + "/.env", { headers })).status, 404);
    const post = (path, input, extra = {}) =>
      fetch(base + path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json", ...extra },
        body: JSON.stringify(input),
      });
    assert.equal(
      (await post("/api/watch", { symbol: "510300.SH", name: "ETF" })).status,
      403,
    );
    assert.equal(
      (
        await post(
          "/api/watch",
          { symbol: "510300.SH", name: "ETF" },
          { "x-volpulse": "1" },
        )
      ).status,
      200,
    );
    assert.equal(
      (await post("/api/indices", { symbols: [] }, { "x-volpulse": "1" }))
        .status,
      200,
    );
    assert.equal(
      (
        await post(
          "/api/monitor",
          {
            slopeWindow: 10,
            pollingIntervalSec: 8,
            expandThresholdPct: 8,
            matchMode: "OR",
          },
          { "x-volpulse": "1" },
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await post(
          "/api/watch-rule",
          {
            symbol: "510300.SH",
            alertEnabled: false,
            customThresholds: { cooldownMinutes: 7 },
          },
          { "x-volpulse": "1" },
        )
      ).status,
      200,
    );
    const controller = new AbortController();
    const events = await fetch(base + "/api/events", {
      headers,
      signal: controller.signal,
    });
    assert.equal(events.headers.get("content-type"), "text/event-stream");
    controller.abort();
    await stop();
    base = await start();
    const settings = await (
      await fetch(base + "/api/settings", { headers })
    ).json();
    const fixture = new DatabaseSync(join(dir, "market.sqlite"));
    for (const d of ["2020-03-06", "2020-03-09", "2020-03-11"]) {
      for (const symbol of ["000001.SH", "399106.SZ"])
        fixture
          .prepare("INSERT INTO intraday_bars VALUES (?,?,0,?,1,1,1,1,?)")
          .run(symbol, d, "09:31", "test");
    }
    fixture.close();
    for (const [d, previous] of [
      ["2020-03-09", "2020-03-06"],
      ["2020-03-11", null],
    ]) {
      const h = await (
        await fetch(base + "/api/history?replay=1&date=" + d, { headers })
      ).json();
      assert.deepEqual(
        h.frames.map((f) => f.minuteIndex),
        [null, 0],
      );
      assert.equal(h.frames[1].market.turnover, 2);
      if (!previous) assert.equal(h.frames[1].market.metrics, null);
      assert.equal(h.prev, previous);
      assert.equal(h.prevSeries.length, previous ? 1 : 0);
    }
    assert.equal(settings.monitor.slopeWindow, 10);
    assert.equal(settings.monitor.expandThresholdPct, 8);
    assert.equal(settings.monitor.pollingIntervalSec, 8);
    assert.equal(settings.monitor.matchMode, "OR");
    assert.equal(settings.watch[0].alertEnabled, false);
    assert.equal(
      JSON.parse(settings.watch[0].customThresholdsJson).cooldownMinutes,
      7,
    );
    const trial = await (
      await fetch(
        base +
          "/api/history?date=2020-03-09&replay=1&params=" +
          encodeURIComponent(JSON.stringify({ slopeWindow: 3 })),
        { headers },
      )
    ).json();
    assert.equal(trial.charts.MARKET_TOTAL.slopeWindow, 3);
    assert.equal(trial.charts["510300.SH"].symbol, "510300.SH");
    assert.equal(
      (await (await fetch(base + "/api/settings", { headers })).json()).monitor
        .slopeWindow,
      10,
    );
    assert.deepEqual(settings.indices, []);
    assert.equal(settings.watch[0].symbol, "510300.SH");
  } finally {
    await stop();
    await delay(60);
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});
