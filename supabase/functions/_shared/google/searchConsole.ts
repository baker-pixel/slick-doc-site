// Pure helpers for Search Console reports.

/** Google finalises search data about this many days late. */
const LAG_DAYS = 3;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The last `days` final days, and the same number of days before them (inclusive dates). */
export function searchWindows(days: number, now = Date.now()) {
  const at = (ago: number) => iso(now - ago * 86_400_000);
  return {
    current: { startDate: at(LAG_DAYS + days - 1), endDate: at(LAG_DAYS) },
    previous: { startDate: at(LAG_DAYS + days * 2 - 1), endDate: at(LAG_DAYS + days) },
  };
}

export const toMetrics = (r: any) => ({
  clicks: Number(r?.clicks ?? 0),
  impressions: Number(r?.impressions ?? 0),
  ctr: Number(r?.ctr ?? 0),
  position: Number(r?.position ?? 0),
});
