import type { LiveDashboardPayload, StatsSnapshot } from '../types.ts';

declare const __STATIC_BUILD__: boolean;

export interface LoadedDashboard {
  mode: 'live' | 'static';
  stats: StatsSnapshot;
  live?: LiveDashboardPayload;
}

export function isStaticForced(): boolean {
  if (typeof __STATIC_BUILD__ !== 'undefined' && __STATIC_BUILD__) return true;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'static') return true;
  }
  return false;
}

function getStatsUrl(): string {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const custom = params.get('data');
    if (custom) return custom;
  }
  return './stats.json';
}

export async function loadDashboardData(): Promise<LoadedDashboard> {
  const staticForced = isStaticForced();

  if (!staticForced) {
    try {
      const res = await fetch('/api/dashboard', { cache: 'no-store' });
      if (res.ok) {
        const live = (await res.json()) as LiveDashboardPayload;
        if (live && live.mode === 'live' && live.stats) {
          return { mode: 'live', stats: live.stats, live };
        }
      }
    } catch {
      // Fall back cleanly to static mode
    }
  }

  const res = await fetch(getStatsUrl(), { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`无法加载静态统计数据 (${res.status})，请先运行 npm run sync 或 npm run export 生成 stats.json`);
  }
  const stats = (await res.json()) as StatsSnapshot;
  return { mode: 'static', stats };
}
