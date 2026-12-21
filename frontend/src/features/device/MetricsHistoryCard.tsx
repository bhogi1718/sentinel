import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { metricsApi } from "@/api/metrics.api";
import type { HistoryRange, MetricPoint } from "@/api/metrics.api";
import type { DeviceRef } from "@/api/paths";
import { queryKeys } from "@/api/queryKeys";
import { Card, SectionLabel, Segmented } from "@/components/ui/kit";

const RANGES: { value: HistoryRange; label: string }[] = [
  { value: "1h", label: "1h" },
  { value: "6h", label: "6h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
];

const RANGE_MS: Record<HistoryRange, number> = { "1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000, "7d": 604_800_000 };

const SERIES = [
  { key: "cpuPercent", label: "CPU", text: "text-primary", bg: "bg-primary" },
  { key: "memoryPercent", label: "Memory", text: "text-tertiary", bg: "bg-tertiary" },
  { key: "diskPercent", label: "Disk", text: "text-on-surface-variant", bg: "bg-on-surface-variant" },
] as const;

const WIDTH = 600;
const HEIGHT = 140;

/// A reading further apart than this breaks the line: the laptop was off or
/// offline, and drawing across the gap would pretend otherwise.
function gapMs(range: HistoryRange): number {
  return Math.max(5 * 60_000, RANGE_MS[range] / 24);
}

function pathFor(points: MetricPoint[], key: (typeof SERIES)[number]["key"], range: HistoryRange, now: number): string {
  const start = now - RANGE_MS[range];
  const gap = gapMs(range);
  let d = "";
  let previous: number | null = null;
  for (const point of points) {
    const t = new Date(point.at).getTime();
    const x = ((t - start) / RANGE_MS[range]) * WIDTH;
    const y = HEIGHT - (Math.min(100, Math.max(0, point[key])) / 100) * HEIGHT;
    d += previous !== null && t - previous <= gap ? ` L${x.toFixed(1)} ${y.toFixed(1)}` : ` M${x.toFixed(1)} ${y.toFixed(1)}`;
    previous = t;
  }
  return d.trim();
}

/// CPU, memory and disk over the last hour to week, from the readings the
/// server takes about once a minute while the laptop is online.
export function MetricsHistoryCard({ deviceRef }: { deviceRef: DeviceRef }) {
  const [range, setRange] = useState<HistoryRange>("1h");
  const { data, isLoading, isError, dataUpdatedAt } = useQuery({
    queryKey: queryKeys.metricHistory(deviceRef.deviceId, range),
    queryFn: () => metricsApi.history(deviceRef, range),
    refetchInterval: 60_000,
  });

  // The query's own fetch time, not Date.now(): the chart's right edge is
  // when the data was read.
  const now = dataUpdatedAt || 0;
  const hasData = data !== undefined && data.length > 0;

  return (
    <Card className="flex flex-col gap-md p-md">
      <SectionLabel trailing={<Segmented options={RANGES} value={range} onChange={setRange} />}>History</SectionLabel>

      {isError ? (
        <p className="text-body-sm text-error">Couldn&apos;t load the history.</p>
      ) : isLoading ? (
        <p className="text-body-sm text-on-surface-variant">Loading…</p>
      ) : !hasData ? (
        <p className="text-body-sm text-on-surface-variant">
          No readings in this period yet. The server records one about every minute while the laptop is online.
        </p>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="h-36 w-full"
            preserveAspectRatio="none"
            role="img"
            aria-label={`CPU, memory and disk usage over the last ${range}`}
          >
            {[0, 25, 50, 75, 100].map((tick) => (
              <line
                key={tick}
                x1={0}
                x2={WIDTH}
                y1={HEIGHT - (tick / 100) * HEIGHT}
                y2={HEIGHT - (tick / 100) * HEIGHT}
                stroke="currentColor"
                className="text-outline-variant"
                strokeWidth={0.5}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {SERIES.map((series) => (
              <path
                key={series.key}
                d={pathFor(data, series.key, range, now)}
                fill="none"
                stroke="currentColor"
                className={series.text}
                strokeWidth={1.75}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          <div className="flex flex-wrap items-center gap-md font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">
            {SERIES.map((series) => (
              <span key={series.key} className="flex items-center gap-1.5">
                <span className={`h-0.5 w-4 rounded ${series.bg}`} />
                {series.label} {Math.round(data[data.length - 1][series.key])}%
              </span>
            ))}
            <span className="ml-auto">0–100%</span>
          </div>
        </>
      )}
    </Card>
  );
}
