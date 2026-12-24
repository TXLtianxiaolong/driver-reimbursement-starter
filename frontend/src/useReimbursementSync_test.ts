import {
  createReimbursementSyncController,
  DEFAULT_SYNC_INTERVAL_MS,
} from "./useReimbursementSync.ts";

function assertEquals<T>(actual: T, expected: T): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

class FakeClock {
  nowMs = 1000;
  private nextHandle = 1;
  private intervals = new Map<number, { callback: () => void; intervalMs: number; nextRunAt: number }>();

  get activeIntervalCount(): number {
    return this.intervals.size;
  }

  now = (): number => this.nowMs;

  scheduleInterval = (callback: () => void, ms: number): number => {
    const id = this.nextHandle++;
    this.intervals.set(id, {
      callback,
      intervalMs: ms,
      nextRunAt: this.nowMs + ms,
    });
    return id;
  };

  clearInterval = (handle: unknown): void => {
    this.intervals.delete(handle as number);
  };

  advance(ms: number): void {
    const target = this.nowMs + ms;
    while (true) {
      let nextEntry: [number, { callback: () => void; intervalMs: number; nextRunAt: number }] | null =
        null;
      for (const entry of this.intervals.entries()) {
        if (entry[1].nextRunAt <= target) {
          if (!nextEntry || entry[1].nextRunAt < nextEntry[1].nextRunAt) {
            nextEntry = entry;
          }
        }
      }
      if (!nextEntry) break;
      const [id, timer] = nextEntry;
      this.nowMs = timer.nextRunAt;
      timer.nextRunAt += timer.intervalMs;
      if (this.intervals.has(id)) {
        timer.callback();
      }
    }
    this.nowMs = target;
  }
}

Deno.test("mounts with immediate fetch and polls every 5s when visible while skipping in-flight", async () => {
  const clock = new FakeClock();
  const requests: { signal: AbortSignal; deferred: Deferred<string> }[] = [];
  const received: string[] = [];
  const errors: string[] = [];
  let initialDone = 0;

  const controller = createReimbursementSyncController<string>({
    fetcher: (signal) => {
      const deferred = createDeferred<string>();
      requests.push({ signal, deferred });
      return deferred.promise;
    },
    onData: (value) => received.push(value),
    onSyncError: (message) => errors.push(message),
    onInitialLoadDone: () => {
      initialDone++;
    },
    isVisible: () => true,
    now: clock.now,
    scheduleInterval: clock.scheduleInterval,
    clearInterval: clock.clearInterval,
  });

  controller.start();
  assertEquals(requests.length, 1);
  assertEquals(clock.activeIntervalCount, 1);

  // While mount request is still in-flight, 5s tick should be skipped (no pile-up).
  clock.advance(DEFAULT_SYNC_INTERVAL_MS);
  assertEquals(requests.length, 1);

  requests[0].deferred.resolve("initial");
  await flushMicrotasks();
  assertEquals(received, ["initial"]);
  assertEquals(initialDone, 1);
  assertEquals(errors, [""]);

  // Next 5s tick fires a poll request.
  clock.advance(DEFAULT_SYNC_INTERVAL_MS);
  assertEquals(requests.length, 2);

  // Another 5s tick while poll #2 is still pending should also be skipped.
  clock.advance(DEFAULT_SYNC_INTERVAL_MS);
  assertEquals(requests.length, 2);

  requests[1].deferred.resolve("poll-1");
  await flushMicrotasks();
  assertEquals(received, ["initial", "poll-1"]);

  // After poll #2 finishes, next 5s tick polls again.
  clock.advance(DEFAULT_SYNC_INTERVAL_MS);
  assertEquals(requests.length, 3);
  requests[2].deferred.resolve("poll-2");
  await flushMicrotasks();
  assertEquals(received, ["initial", "poll-1", "poll-2"]);

  controller.stop();
});

Deno.test("pauses polling while hidden and refreshes immediately when returning visible", async () => {
  const clock = new FakeClock();
  let visible = true;
  let fetchCount = 0;
  const received: string[] = [];

  const controller = createReimbursementSyncController<string>({
    fetcher: () => {
      fetchCount++;
      return Promise.resolve(`v${fetchCount}`);
    },
    onData: (value) => received.push(value),
    onSyncError: () => {},
    isVisible: () => visible,
    now: clock.now,
    scheduleInterval: clock.scheduleInterval,
    clearInterval: clock.clearInterval,
  });

  controller.start();
  await flushMicrotasks();
  assertEquals(fetchCount, 1);
  assertEquals(clock.activeIntervalCount, 1);

  // Hide tab -> timer pauses and advancing 20s produces zero polls.
  visible = false;
  controller.handleVisibilityChange();
  assertEquals(clock.activeIntervalCount, 0);

  clock.advance(DEFAULT_SYNC_INTERVAL_MS * 4);
  await flushMicrotasks();
  assertEquals(fetchCount, 1);

  // Return visible -> immediate refresh and polling resumes.
  visible = true;
  controller.handleVisibilityChange();
  await flushMicrotasks();
  assertEquals(fetchCount, 2);
  assertEquals(received, ["v1", "v2"]);
  assertEquals(clock.activeIntervalCount, 1);

  clock.advance(DEFAULT_SYNC_INTERVAL_MS);
  await flushMicrotasks();
  assertEquals(fetchCount, 3);

  controller.stop();
});

Deno.test("coalesces simultaneous visibilitychange and focus events into a single request", async () => {
  const clock = new FakeClock();
  let visible = true;
  let fetchCount = 0;

  const controller = createReimbursementSyncController<string>({
    fetcher: () => {
      fetchCount++;
      return Promise.resolve(`v${fetchCount}`);
    },
    onData: () => {},
    onSyncError: () => {},
    isVisible: () => visible,
    now: clock.now,
    scheduleInterval: clock.scheduleInterval,
    clearInterval: clock.clearInterval,
  });

  controller.start();
  await flushMicrotasks();
  assertEquals(fetchCount, 1);

  visible = false;
  controller.handleVisibilityChange();

  // Both visibilitychange and focus fire within the coalesce window.
  clock.advance(1000);
  visible = true;
  controller.handleVisibilityChange();
  clock.advance(40);
  controller.handleWindowFocus();
  await flushMicrotasks();
  assertEquals(fetchCount, 2);

  // Focus firing after the coalesce window triggers a fresh wake sync.
  clock.advance(200);
  controller.handleWindowFocus();
  await flushMicrotasks();
  assertEquals(fetchCount, 3);

  controller.stop();
});

Deno.test("discards slow stale response arriving after refreshAfterWrite and aborts old request", async () => {
  const clock = new FakeClock();
  const requests: { signal: AbortSignal; deferred: Deferred<string> }[] = [];
  const received: string[] = [];
  const errors: string[] = [];

  const controller = createReimbursementSyncController<string>({
    fetcher: (signal) => {
      const deferred = createDeferred<string>();
      requests.push({ signal, deferred });
      return deferred.promise;
    },
    onData: (value) => received.push(value),
    onSyncError: (message) => errors.push(message),
    isVisible: () => true,
    now: clock.now,
    scheduleInterval: clock.scheduleInterval,
    clearInterval: clock.clearInterval,
  });

  controller.start();
  requests[0].deferred.resolve("initial");
  await flushMicrotasks();
  assertEquals(received, ["initial"]);

  // Slow poll starts.
  clock.advance(DEFAULT_SYNC_INTERVAL_MS);
  assertEquals(requests.length, 2);
  assertEquals(requests[1].signal.aborted, false);

  // Write completes and triggers refreshAfterWrite before slow poll returns.
  const writeRefreshPromise = controller.refreshAfterWrite();
  assertEquals(requests.length, 3);
  assertEquals(requests[1].signal.aborted, true);

  // Newer refreshAfterWrite finishes first.
  requests[2].deferred.resolve("after-write-latest");
  const ok = await writeRefreshPromise;
  assertEquals(ok, true);
  assertEquals(received, ["initial", "after-write-latest"]);

  // Even if slow poll ignores AbortSignal and resolves later with stale data, it is discarded.
  requests[1].deferred.resolve("stale-poll-data");
  await flushMicrotasks();
  assertEquals(received, ["initial", "after-write-latest"]);
  assertEquals(errors[errors.length - 1], "");

  controller.stop();
});

Deno.test("stop cancels timers, aborts in-flight requests, and ignores late responses", async () => {
  const clock = new FakeClock();
  const requests: { signal: AbortSignal; deferred: Deferred<string> }[] = [];
  const received: string[] = [];
  const errors: string[] = [];

  const controller = createReimbursementSyncController<string>({
    fetcher: (signal) => {
      const deferred = createDeferred<string>();
      requests.push({ signal, deferred });
      return deferred.promise;
    },
    onData: (value) => received.push(value),
    onSyncError: (message) => errors.push(message),
    isVisible: () => true,
    now: clock.now,
    scheduleInterval: clock.scheduleInterval,
    clearInterval: clock.clearInterval,
  });

  controller.start();
  assertEquals(requests.length, 1);
  assertEquals(clock.activeIntervalCount, 1);

  // Unmount / sign-out stops controller while request is still pending.
  controller.stop();
  assertEquals(requests[0].signal.aborted, true);
  assertEquals(clock.activeIntervalCount, 0);

  // Late response from old session must not write data or errors.
  requests[0].deferred.resolve("old-account-data");
  await flushMicrotasks();
  assertEquals(received, []);
  assertEquals(errors, []);

  // Advancing time or firing events after stop must not issue any new requests.
  clock.advance(DEFAULT_SYNC_INTERVAL_MS * 3);
  controller.handleVisibilityChange();
  controller.handleWindowFocus();
  assertEquals(requests.length, 1);
});

Deno.test("retains previous data on sync error, reports failure on refreshAfterWrite, and clears error on recovery", async () => {
  const clock = new FakeClock();
  let mode: "ok" | "fail" = "ok";
  let version = 0;
  let latestData: string | null = null;
  let latestError = "";

  const controller = createReimbursementSyncController<string>({
    fetcher: () => {
      if (mode === "fail") {
        return Promise.reject(new Error("网络连接失败"));
      }
      version++;
      return Promise.resolve(`snapshot-${version}`);
    },
    onData: (value) => {
      latestData = value;
    },
    onSyncError: (message) => {
      latestError = message;
    },
    isVisible: () => true,
    now: clock.now,
    scheduleInterval: clock.scheduleInterval,
    clearInterval: clock.clearInterval,
  });

  controller.start();
  await flushMicrotasks();
  assertEquals(latestData, "snapshot-1");
  assertEquals(latestError, "");

  // Polling fails -> keep previous snapshot and record syncError.
  mode = "fail";
  clock.advance(DEFAULT_SYNC_INTERVAL_MS);
  await flushMicrotasks();
  assertEquals(latestData, "snapshot-1");
  assertEquals(latestError, "网络连接失败");

  // refreshAfterWrite also fails -> returns false and keeps old data.
  const writeRefreshOk = await controller.refreshAfterWrite();
  assertEquals(writeRefreshOk, false);
  assertEquals(latestData, "snapshot-1");
  assertEquals(latestError, "网络连接失败");

  // Recovery clears syncError and updates data.
  mode = "ok";
  const manualOk = await controller.refreshManual();
  assertEquals(manualOk, true);
  assertEquals(latestData, "snapshot-2");
  assertEquals(latestError, "");

  controller.stop();
});
