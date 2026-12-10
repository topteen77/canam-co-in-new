import React, { useCallback, useEffect, useRef, useState } from 'react';

export type NetworkSpeedStatus = 'good' | 'low' | 'offline';

interface NetworkConnectionLike {
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
  saveData?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

export interface MobileNetworkState {
  status: NetworkSpeedStatus;
  effectiveType: string | null;
  downlink: number | null;
  rtt: number | null;
  checking: boolean;
  recheck: () => void;
}

const PROBE_INTERVAL_MS = 25000;
const PROBE_TIMEOUT_MS = 4500;
const LOW_DOWNLINK_MBPS = 1.5;
const LOW_RTT_MS = 800;
const LOW_PROBE_RTT_MS = 1200;

function getConnection(): NetworkConnectionLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    connection?: NetworkConnectionLike;
    mozConnection?: NetworkConnectionLike;
    webkitConnection?: NetworkConnectionLike;
  };
  return nav.connection || nav.mozConnection || nav.webkitConnection || null;
}

function classifyFromConnection(
  conn: NetworkConnectionLike | null,
  probeRtt: number | null,
  probeFailed: boolean
): NetworkSpeedStatus {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline';
  }
  if (probeFailed) {
    return 'offline';
  }

  if (conn) {
    const eff = String(conn.effectiveType || '').toLowerCase();
    if (eff === 'slow-2g' || eff === '2g' || eff === '3g') {
      return 'low';
    }
    if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < LOW_DOWNLINK_MBPS) {
      return 'low';
    }
    if (typeof conn.rtt === 'number' && conn.rtt >= LOW_RTT_MS) {
      return 'low';
    }
  }

  if (probeRtt !== null && probeRtt >= LOW_PROBE_RTT_MS) {
    return 'low';
  }

  return 'good';
}

export function useMobileNetworkStatus(): MobileNetworkState {
  const [effectiveType, setEffectiveType] = useState<string | null>(() => {
    const conn = getConnection();
    return conn?.effectiveType ? String(conn.effectiveType).toUpperCase() : null;
  });
  const [downlink, setDownlink] = useState<number | null>(() => {
    const conn = getConnection();
    return typeof conn?.downlink === 'number' ? conn.downlink : null;
  });
  const [rtt, setRtt] = useState<number | null>(() => {
    const conn = getConnection();
    return typeof conn?.rtt === 'number' && conn.rtt > 0 ? conn.rtt : null;
  });
  const [status, setStatus] = useState<NetworkSpeedStatus>(() =>
    classifyFromConnection(getConnection(), null, false)
  );
  const [checking, setChecking] = useState(false);

  const probeRttRef = useRef<number | null>(null);
  const probeFailedRef = useRef(false);

  const syncFromNavigator = useCallback(() => {
    const conn = getConnection();
    setEffectiveType(conn?.effectiveType ? String(conn.effectiveType).toUpperCase() : null);
    setDownlink(typeof conn?.downlink === 'number' ? conn.downlink : null);
    const navRtt = typeof conn?.rtt === 'number' && conn.rtt > 0 ? conn.rtt : null;
    setRtt(probeRttRef.current ?? navRtt);
    setStatus(classifyFromConnection(conn, probeRttRef.current, probeFailedRef.current));
  }, []);

  const runProbe = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      probeFailedRef.current = true;
      probeRttRef.current = null;
      syncFromNavigator();
      return;
    }

    setChecking(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    const start = performance.now();

    try {
      const res = await fetch(`/version.json?netcheck=${Date.now()}`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const elapsed = Math.round(performance.now() - start);
      if (!res.ok) {
        probeRttRef.current = elapsed;
        probeFailedRef.current = false;
      } else {
        probeRttRef.current = elapsed;
        probeFailedRef.current = false;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        // Timed out -> treat as very slow internet
        probeRttRef.current = PROBE_TIMEOUT_MS;
        probeFailedRef.current = false;
      } else {
        probeRttRef.current = null;
        probeFailedRef.current = true;
      }
    } finally {
      window.clearTimeout(timer);
      setChecking(false);
      syncFromNavigator();
    }
  }, [syncFromNavigator]);

  useEffect(() => {
    syncFromNavigator();
    if (typeof window === 'undefined') return;

    void runProbe();

    const handleOnline = () => {
      probeFailedRef.current = false;
      syncFromNavigator();
      void runProbe();
    };
    const handleOffline = () => {
      probeFailedRef.current = true;
      syncFromNavigator();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runProbe();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    const conn = getConnection();
    const handleConnChange = () => {
      syncFromNavigator();
      void runProbe();
    };
    conn?.addEventListener?.('change', handleConnChange);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void runProbe();
      }
    }, PROBE_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      conn?.removeEventListener?.('change', handleConnChange);
      window.clearInterval(interval);
    };
  }, [runProbe, syncFromNavigator]);

  return {
    status,
    effectiveType,
    downlink,
    rtt,
    checking,
    recheck: () => {
      void runProbe();
    },
  };
}

function formatSpeedDetail(net: MobileNetworkState): string {
  const parts: string[] = [];
  if (net.effectiveType) parts.push(net.effectiveType);
  if (net.downlink !== null && net.downlink > 0) {
    parts.push(`${net.downlink.toFixed(1)} Mbps`);
  }
  if (net.rtt !== null && net.rtt > 0) {
    parts.push(`${net.rtt} ms`);
  }
  return parts.join(' · ');
}

interface SpeedIconProps {
  status: NetworkSpeedStatus;
  className?: string;
}

const SpeedSignalIcon: React.FC<SpeedIconProps> = ({ status, className = 'w-4 h-4' }) => {
  if (status === 'offline') {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2 20h.01" />
        <path d="M7 20v-4" opacity="0.35" />
        <path d="M12 20v-8" opacity="0.35" />
        <path d="M17 20V8" opacity="0.35" />
        <path d="M22 4 4 22" />
      </svg>
    );
  }

  if (status === 'low') {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 20v-4" />
        <path d="M10 20v-8" opacity="0.28" />
        <path d="M16 20v-12" opacity="0.28" />
        <path d="M22 20V4" opacity="0.28" />
      </svg>
    );
  }

  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 20v-4" />
      <path d="M10 20v-8" />
      <path d="M16 20v-12" />
      <path d="M22 20V4" />
    </svg>
  );
};

interface MobileInternetSpeedButtonProps {
  network: MobileNetworkState;
}

export const MobileInternetSpeedButton: React.FC<MobileInternetSpeedButtonProps> = ({ network }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
    };
  }, [open]);

  const btnTone =
    network.status === 'offline'
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : network.status === 'low'
      ? 'bg-amber-50 text-amber-700 border-amber-300'
      : 'bg-emerald-50 text-emerald-700 border-emerald-200';

  const statusLabel =
    network.status === 'offline'
      ? 'No Internet'
      : network.status === 'low'
      ? 'Low Internet Speed'
      : 'Good Internet';

  const detail = formatSpeedDetail(network);

  const compactLabel =
    network.status === 'offline'
      ? 'Offline'
      : network.status === 'low'
      ? 'Slow'
      : network.downlink !== null && network.downlink > 0
      ? `${network.downlink.toFixed(0)} Mbps`
      : network.effectiveType || 'Online';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`app-header-btn ${btnTone} relative`}
        title={detail ? `${statusLabel} (${detail})` : statusLabel}
        aria-label={statusLabel}
        aria-expanded={open}
      >
        <SpeedSignalIcon status={network.status} className="w-4 h-4" />
        <span className="hidden md:inline text-xs font-semibold">{compactLabel}</span>
        {network.status !== 'good' && (
          <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5" aria-hidden>
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${
                network.status === 'offline' ? 'bg-rose-500' : 'bg-amber-500'
              }`}
            />
            <span
              className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                network.status === 'offline' ? 'bg-rose-600' : 'bg-amber-500'
              }`}
            />
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg z-[90]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900">{statusLabel}</span>
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                network.status === 'offline'
                  ? 'bg-rose-600'
                  : network.status === 'low'
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
              }`}
            />
          </div>
          <p className="mt-1 text-[11px] text-slate-600">
            {network.status === 'offline'
              ? 'Device is offline. Reconnect to sync changes.'
              : detail || 'Connection speed looks normal.'}
          </p>
          <button
            type="button"
            onClick={() => network.recheck()}
            disabled={network.checking}
            className="mt-2.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {network.checking ? 'Checking…' : 'Check speed'}
          </button>
        </div>
      )}
    </div>
  );
};

interface MobileLowInternetAlertProps {
  network: MobileNetworkState;
}

export const MobileLowInternetAlert: React.FC<MobileLowInternetAlertProps> = ({ network }) => {
  const [dismissedForStatus, setDismissedForStatus] = useState<NetworkSpeedStatus | null>(null);

  useEffect(() => {
    if (network.status === 'good') {
      setDismissedForStatus(null);
    }
  }, [network.status]);

  if (network.status === 'good' || dismissedForStatus === network.status) {
    return null;
  }

  const isOffline = network.status === 'offline';
  const detail = formatSpeedDetail(network);

  return (
    <div
      role="alert"
      className={`mx-2 sm:mx-4 mt-2 mb-1 rounded-xl border px-3 py-2.5 shadow-sm flex items-start gap-2.5 ${
        isOffline
          ? 'bg-rose-50 border-rose-200 text-rose-900'
          : 'bg-amber-50 border-amber-300 text-amber-950'
      }`}
    >
      <div
        className={`mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${
          isOffline ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
        }`}
      >
        <SpeedSignalIcon status={network.status} className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-bold leading-snug">
          {isOffline ? 'No internet connection' : 'Low internet speed alert'}
        </div>
        <div className="text-[11px] leading-snug opacity-90 mt-0.5">
          {isOffline
            ? 'You are offline. Some features may not work until you reconnect.'
            : `${detail ? `${detail} — ` : ''}Slow network detected. Pages or saves may take longer.`}
        </div>
      </div>
      <div className="flex items-center gap-1 flex-shrink-0">
        <button
          type="button"
          onClick={() => network.recheck()}
          disabled={network.checking}
          className={`rounded-md px-2 py-1 text-[11px] font-semibold border ${
            isOffline
              ? 'border-rose-300 bg-white text-rose-700'
              : 'border-amber-300 bg-white text-amber-800'
          } disabled:opacity-50`}
        >
          {network.checking ? '…' : 'Retry'}
        </button>
        <button
          type="button"
          onClick={() => setDismissedForStatus(network.status)}
          aria-label="Dismiss internet alert"
          className="rounded-md p-1 opacity-70 hover:opacity-100"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
};
