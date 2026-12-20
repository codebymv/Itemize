'use strict';

/**
 * Preloaded into the API process with `node -r`, after guard.js. Product code
 * is not changed. Every checkout from the pg pool goes through
 * Pool.prototype.connect, pool.query included, so wrapping that one method
 * times how long each caller waits for a connection. The pool's own counters
 * are read at every checkout and on a timer.
 *
 * The harness talks to it over the child_process IPC channel, a local pipe
 * between the two processes. Wait times are handed over in a file.
 */
const fs = require('node:fs');
const { monitorEventLoopDelay, performance } = require('node:perf_hooks');
const guard = require('./guard');

const SAMPLE_MS = 25;
const LOOP_RESOLUTION_MS = 10;

// The API runs in backend/, so this is the copy of pg that the API itself loads.
const { Pool } = require(require.resolve('pg', { paths: [process.cwd()] }));

const pools = new Set();
const loop = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS });
let waits = new Float64Array(1 << 16);
let window;

function begin() {
  window = {
    checkouts: 0, failed: 0, opened: 0, peakWaiters: 0, peakOpen: 0,
    samples: 0, waitingSum: 0, waitingMax: 0, openSum: 0, openMax: 0, idleSum: 0, idleMin: null,
    busySum: 0, busyMax: 0,
    cpu: process.cpuUsage(), startedAt: performance.now(),
  };
  loop.reset();
}

function watch(pool) {
  if (pools.has(pool)) return;
  pools.add(pool);
  // Emitted once for each new connection to the database.
  pool.on('connect', () => { window.opened += 1; });
}

const connect = Pool.prototype.connect;
Pool.prototype.connect = function timedConnect(callback) {
  watch(this);
  const active = window;
  const index = active.checkouts;
  active.checkouts += 1;
  if (index >= waits.length) {
    const larger = new Float64Array(waits.length * 2);
    larger.set(waits);
    waits = larger;
  }
  waits[index] = Number.NaN;
  const started = performance.now();
  const finish = (error) => {
    // A checkout that outlives its window belongs to neither.
    if (active !== window) return;
    if (error) active.failed += 1;
    waits[index] = performance.now() - started;
  };

  let result;
  if (typeof callback === 'function') {
    result = connect.call(this, (error, client, release) => {
      finish(error);
      callback(error, client, release);
    });
  } else {
    result = connect.call(this);
    result.then(() => finish(), finish);
  }
  // A caller that an idle connection serves on the next tick is not waiting for one.
  const waiters = Math.max(0, this.waitingCount - this.idleCount);
  if (waiters > active.peakWaiters) active.peakWaiters = waiters;
  if (this.totalCount > active.peakOpen) active.peakOpen = this.totalCount;
  return result;
};

setInterval(() => {
  for (const pool of pools) {
    const waiting = Math.max(0, pool.waitingCount - pool.idleCount);
    const busy = pool.totalCount - pool.idleCount;
    window.samples += 1;
    window.waitingSum += waiting;
    window.waitingMax = Math.max(window.waitingMax, waiting);
    window.openSum += pool.totalCount;
    window.openMax = Math.max(window.openMax, pool.totalCount);
    window.idleSum += pool.idleCount;
    window.idleMin = window.idleMin === null ? pool.idleCount : Math.min(window.idleMin, pool.idleCount);
    window.busySum += busy;
    window.busyMax = Math.max(window.busyMax, busy);
  }
}, SAMPLE_MS).unref();

function end(file) {
  const finished = window;
  const cpu = process.cpuUsage(finished.cpu);
  const elapsedMs = performance.now() - finished.startedAt;
  // Checkouts still waiting when the window closes have no wait time yet and are left out.
  const complete = waits.subarray(0, finished.checkouts).filter((value) => !Number.isNaN(value));
  fs.writeFileSync(file, Buffer.from(complete.buffer, complete.byteOffset, complete.byteLength));
  const mean = (sum) => (finished.samples ? sum / finished.samples : null);
  const late = (nanoseconds) => Math.max(0, nanoseconds / 1e6 - LOOP_RESOLUTION_MS);
  return {
    elapsedMs,
    pools: pools.size,
    poolMax: pools.size ? Math.max(...Array.from(pools, (pool) => pool.options.max)) : null,
    checkouts: finished.checkouts,
    recordedWaits: complete.length,
    failedCheckouts: finished.failed,
    connectionsOpened: finished.opened,
    peakWaiters: Math.max(finished.peakWaiters, finished.waitingMax),
    peakOpen: Math.max(finished.peakOpen, finished.openMax),
    sampleIntervalMs: SAMPLE_MS,
    samples: finished.samples,
    meanWaiters: mean(finished.waitingSum),
    meanOpen: mean(finished.openSum),
    meanIdle: mean(finished.idleSum),
    minIdle: finished.idleMin,
    meanBusy: mean(finished.busySum),
    peakBusy: finished.busyMax,
    cpuMs: (cpu.user + cpu.system) / 1000,
    loopDelayMs: loop.count
      ? { p50: late(loop.percentile(50)), p99: late(loop.percentile(99)), max: late(loop.max) }
      : null,
    refusedConnections: guard.refused(),
  };
}

begin();
loop.enable();

process.on('message', (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.command === 'begin') {
    begin();
    process.send({ id: message.id });
  } else if (message.command === 'end') {
    let reply;
    try {
      reply = { id: message.id, result: end(message.file) };
    } catch (error) {
      reply = { id: message.id, error: String(error && error.message) };
    }
    begin();
    process.send(reply);
  } else if (message.command === 'stop') {
    // Nest listens for this and closes the server and the pool. If nothing answers, leave anyway.
    setTimeout(() => process.exit(0), 8000).unref();
    process.emit('SIGTERM', 'SIGTERM');
  }
});

// The API must never outlive the harness.
process.on('disconnect', () => process.exit(0));
