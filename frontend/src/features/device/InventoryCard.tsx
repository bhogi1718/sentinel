import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { inventoryApi } from "@/api/inventory.api";
import type { DeviceRef } from "@/api/paths";
import { queryKeys } from "@/api/queryKeys";
import { Card, Input, SectionLabel } from "@/components/ui/kit";
import { formatBytes } from "@/lib/format";
import { formatRelativeTime } from "@/lib/time";

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">{label}</span>
      <span className="truncate text-body-sm text-on-surface">{value ?? "Unknown"}</span>
    </div>
  );
}

/// What the laptop is (model, serial number, processor, memory, disks,
/// Windows) and what is installed on it, as its agent reported.
export function InventoryCard({ deviceRef }: { deviceRef: DeviceRef }) {
  const [filter, setFilter] = useState("");
  const { data, isLoading, isError } = useQuery({
    queryKey: queryKeys.inventory(deviceRef.deviceId),
    queryFn: () => inventoryApi.forDevice(deviceRef),
  });

  const needle = filter.trim().toLowerCase();
  const programs = data?.programs.filter((p) => needle === "" || p.name.toLowerCase().includes(needle)) ?? [];

  return (
    <Card className="flex flex-col gap-md p-md">
      <SectionLabel trailing={data ? <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">Reported {formatRelativeTime(data.collectedAt)}</span> : undefined}>
        Hardware and software
      </SectionLabel>

      {isError ? (
        <p className="text-body-sm text-error">Couldn&apos;t load the inventory.</p>
      ) : isLoading ? (
        <p className="text-body-sm text-on-surface-variant">Loading…</p>
      ) : !data ? (
        <p className="text-body-sm text-on-surface-variant">
          Nothing reported yet. The agent sends this when it connects (this needs agent version 0.2.0 or newer).
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-md md:grid-cols-3">
            <Fact label="Make and model" value={[data.manufacturer, data.model].filter(Boolean).join(" ") || null} />
            <Fact label="Serial number" value={data.serialNumber} />
            <Fact label="Processor" value={data.cpuName && data.cpuCores ? `${data.cpuName} (${data.cpuCores} cores)` : data.cpuName} />
            <Fact label="Memory" value={data.memoryBytes ? formatBytes(data.memoryBytes) : null} />
            <Fact label="Windows" value={[data.osName, data.osBuild && `build ${data.osBuild}`].filter(Boolean).join(", ") || null} />
            <Fact
              label="Disks"
              value={data.disks.map((d) => `${d.model ?? "Disk"}${d.sizeBytes ? ` · ${formatBytes(d.sizeBytes)}` : ""}`).join("; ") || null}
            />
          </div>

          <div className="flex flex-col gap-sm">
            <SectionLabel>Installed programs ({data.programs.length})</SectionLabel>
            <Input
              icon="search"
              placeholder="Filter programs"
              aria-label="Filter installed programs"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <ul className="flex max-h-72 flex-col divide-y divide-outline-variant overflow-y-auto rounded-lg border border-outline-variant">
              {programs.length === 0 ? (
                <li className="px-3 py-2 text-body-sm text-on-surface-variant">No program matches.</li>
              ) : (
                programs.map((p, i) => (
                  <li key={`${p.name}-${p.version}-${i}`} className="flex items-baseline justify-between gap-md px-3 py-2">
                    <span className="min-w-0 truncate text-body-sm text-on-surface">{p.name}</span>
                    <span className="shrink-0 font-mono text-[11px] text-on-surface-variant">{p.version ?? ""}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </>
      )}
    </Card>
  );
}
