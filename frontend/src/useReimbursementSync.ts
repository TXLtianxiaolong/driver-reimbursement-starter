import { useCallback, useEffect, useRef, useState } from "react";
import { describeError, listReimbursements, type ReimbursementListResponse } from "./api.ts";

export const DEFAULT_SYNC_INTERVAL_MS = 5000;
export const DEFAULT_WAKE_COALESCE_MS = 150;

type SyncTriggerReason = "mount" | "poll" | "wake" | "manual" | "after_write";

interface InFlightRequest {
  seq: number;
  reason: SyncTriggerReason;
  controller: AbortController;
  promise: Promise<boolean>;
}

export interface ReimbursementSyncControllerOptions<T> {
  fetcher: (signal: AbortSignal) => Promise<T>;
  onData: (data: T) => void;
  onSyncError: (message: string) => void;
  onSyncingChange?: (syncing: boolean) => void;
  onInitialLoadDone?: () => void;
  intervalMs?: number;
  coalesceWindowMs?: number;
  isVisible?: () => boolean;
  now?: () => number;
  scheduleInterval?: (callback: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  formatError?: (cause: unknown) => string;
}

export interface ReimbursementSyncController {
  start: () => void;
  stop: () => void;
  handleVisibilityChange: () => void;
  handleWindowFocus: () => void;
  refreshManual: () => Promise<boolean>;
  refreshAfterWrite: () => Promise<boolean>;
}

function defaultIsVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

function defaultScheduleInterval(callback: () => void, ms: number): unknown {
  return globalThis.setInterval(callback, ms);
}

function defaultClearInterval(handle: unknown): void {
  globalThis.clearInterval(handle as ReturnType<typeof setInterval>);
}

export function createReimbursementSyncController<T>(
  options: ReimbursementSyncControllerOptions<T>,
): ReimbursementSyncController {
  const intervalMs = options.intervalMs ?? DEFAULT_SYNC_INTERVAL_MS;
  const coalesceWindowMs = options.coalesceWindowMs ?? DEFAULT_WAKE_COALESCE_MS;
  const isVisible = options.isVisible ?? defaultIsVisible;
  const now = options.now ?? (() => Date.now());
  const scheduleInterval = options.scheduleInterval ?? defaultScheduleInterval;
  const clearScheduledInterval = options.clearInterval ?? defaultClearInterval;
  const formatError = options.formatError ?? describeError;

  let active = false;
  let initialLoadCompleted = false;
  let requestSeq = 0;
  let inFlight: InFlightRequest | null = null;
  let timerHandle: unknown = null;
  let lastWakeAt: number | null = null;

  function markInitialLoadDone() {
    if (initialLoadCompleted) return;
    initialLoadCompleted = true;
    options.onInitialLoadDone?.();
  }

  function clearPollingTimer() {
    if (timerHandle !== null) {
      clearScheduledInterval(timerHandle);
      timerHandle = null;
    }
  }

  function ensurePollingTimer() {
    if (!active || !isVisible() || timerHandle !== null) return;
    timerHandle = scheduleInterval(() => {
      if (!active) return;
      if (!isVisible()) {
        clearPollingTimer();
        return;
      }
      if (inFlight !== null) return;
      void runFetch("poll", false);
    }, intervalMs);
  }

  function restartPollingTimer() {
    clearPollingTimer();
    ensurePollingTimer();
  }

  function clearInFlight(seq: number) {
    if (inFlight !== null && inFlight.seq === seq) {
      inFlight = null;
    }
  }

  function runFetch(reason: SyncTriggerReason, preemptInFlight: boolean): Promise<boolean> {
    if (!active) return Promise.resolve(false);

    if (!preemptInFlight && inFlight !== null) {
      return inFlight.promise;
    }

    if (inFlight !== null) {
      inFlight.controller.abort();
      inFlight = null;
    }

    const seq = ++requestSeq;
    const controller = new AbortController();
    options.onSyncingChange?.(true);

    const promise = (async (): Promise<boolean> => {
      try {
        const result = await options.fetcher(controller.signal);
        if (!active || seq !== requestSeq || controller.signal.aborted) {
          return active && seq !== requestSeq;
        }
        options.onSyncError("");
        options.onData(result);
        markInitialLoadDone();
        return true;
      } catch (cause) {
        if (!active || seq !== requestSeq || controller.signal.aborted) {
          return active && seq !== requestSeq;
        }
        options.onSyncError(formatError(cause));
        markInitialLoadDone();
        return false;
      } finally {
        clearInFlight(seq);
        if (active && seq === requestSeq) {
          options.onSyncingChange?.(false);
        }
      }
    })();

    inFlight = { seq, reason, controller, promise };
    return promise;
  }

  function triggerWakeRefresh() {
    if (!active || !isVisible()) return;
    const currentTime = now();
    if (lastWakeAt !== null && currentTime - lastWakeAt < coalesceWindowMs) {
      return;
    }
    lastWakeAt = currentTime;

    if (
      inFlight !== null &&
      (inFlight.reason === "manual" ||
        inFlight.reason === "after_write" ||
        inFlight.reason === "wake" ||
        inFlight.reason === "mount")
    ) {
      return;
    }

    void runFetch("wake", inFlight?.reason === "poll");
  }

  return {
    start() {
      if (active) return;
      active = true;
      void runFetch("mount", true);
      if (isVisible()) {
        ensurePollingTimer();
      }
    },

    stop() {
      if (!active && timerHandle === null && inFlight === null) return;
      active = false;
      requestSeq++;
      clearPollingTimer();
      if (inFlight !== null) {
        inFlight.controller.abort();
        inFlight = null;
      }
    },

    handleVisibilityChange() {
      if (!active) return;
      if (!isVisible()) {
        clearPollingTimer();
        return;
      }
      restartPollingTimer();
      triggerWakeRefresh();
    },

    handleWindowFocus() {
      if (!active || !isVisible()) return;
      ensurePollingTimer();
      triggerWakeRefresh();
    },

    refreshManual() {
      if (!active) return Promise.resolve(false);
      if (isVisible()) {
        restartPollingTimer();
      }
      return runFetch("manual", true);
    },

    refreshAfterWrite() {
      if (!active) return Promise.resolve(false);
      if (isVisible()) {
        restartPollingTimer();
      }
      return runFetch("after_write", true);
    },
  };
}

export interface UseReimbursementSyncResult {
  data: ReimbursementListResponse | null;
  loading: boolean;
  syncing: boolean;
  syncError: string;
  refreshManual: () => Promise<boolean>;
  refreshAfterWrite: () => Promise<boolean>;
}

export function useReimbursementSync(
  intervalMs = DEFAULT_SYNC_INTERVAL_MS,
): UseReimbursementSyncResult {
  const [data, setData] = useState<ReimbursementListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState("");
  const controllerRef = useRef<ReimbursementSyncController | null>(null);

  useEffect(() => {
    const controller = createReimbursementSyncController<ReimbursementListResponse>({
      fetcher: (signal) => listReimbursements(signal),
      intervalMs,
      onData: (nextData) => setData(nextData),
      onSyncError: (message) => setSyncError(message),
      onSyncingChange: (nextSyncing) => setSyncing(nextSyncing),
      onInitialLoadDone: () => setLoading(false),
    });
    controllerRef.current = controller;

    const onVisibilityChange = () => controller.handleVisibilityChange();
    const onFocus = () => controller.handleWindowFocus();

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    globalThis.addEventListener("focus", onFocus);

    controller.start();

    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      globalThis.removeEventListener("focus", onFocus);
      controller.stop();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [intervalMs]);

  const refreshManual = useCallback(() => {
    return controllerRef.current?.refreshManual() ?? Promise.resolve(false);
  }, []);

  const refreshAfterWrite = useCallback(() => {
    return controllerRef.current?.refreshAfterWrite() ?? Promise.resolve(false);
  }, []);

  return {
    data,
    loading,
    syncing,
    syncError,
    refreshManual,
    refreshAfterWrite,
  };
}
