import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { eventLogApi } from "@/api/eventlog.api";
import type { EventLevel, EventLogName } from "@/api/eventlog.api";
import { extractErrorMessage } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Button, Card, Input, PageHeader, Segmented, StateBlock, StatusPill } from "@/components/ui/kit";
import { useCurrentDevice } from "@/features/devices/DeviceContext";

const RANGES = [
  { value: "1", label: "1 h" },
  { value: "24", label: "24 h" },
  { value: "168", label: "7 d" },
];

function tone(level: string | null): "danger" | "warning" | "default" {
  if (level === "Error" || level === "Critical") return "danger";
  if (level === "Warning") return "warning";
  return "default";
}

export function EventLogPage() {
  const { ref, device } = useCurrentDevice();
  const online = device.isOnline;
  const [log, setLog] = useState<EventLogName>("System");
  const [level, setLevel] = useState<EventLevel>("error");
  const [hours, setHours] = useState("24");
  const [search, setSearch] = useState("");
  const [requested, setRequested] = useState(false);

  const query = { log, level, hours: Number(hours) };
  const { data, isFetching, isError, error, refetch } = useQuery({
    queryKey: queryKeys.eventLog(ref.deviceId, query),
    queryFn: () => eventLogApi.read(ref, query),
    enabled: online && requested,
    staleTime: 30_000,
  });

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (term === "") return data ?? [];
    return (data ?? []).filter((e) => `${e.provider ?? ""} ${e.message ?? ""} ${e.id}`.toLowerCase().includes(term));
  }, [data, search]);

  return (
    <div className="flex flex-col gap-md">
      <PageHeader
        title="Event log"
        subtitle="Read-only Windows event log"
        icon="manage_search"
        trailing={
          <Button
            variant="secondary"
            icon="sync"
            disabled={!online || isFetching}
            onClick={() => (requested ? void refetch() : setRequested(true))}
            aria-label="Load events"
          >
            {requested ? "Refresh" : "Load"}
          </Button>
        }
      />

      <div className="flex flex-col gap-sm">
        <div className="flex flex-col gap-sm sm:flex-row">
          <Segmented
            value={log}
            onChange={setLog}
            options={[
              { value: "System", label: "System" },
              { value: "Application", label: "Application" },
            ]}
            className="sm:w-64"
          />
          <Segmented
            value={level}
            onChange={setLevel}
            options={[
              { value: "error", label: "Errors" },
              { value: "warning", label: "Warnings" },
              { value: "information", label: "Info" },
              { value: "all", label: "All" },
            ]}
            className="sm:flex-1"
          />
          <Segmented value={hours} onChange={setHours} options={RANGES} className="sm:w-48" />
        </div>
        <Input icon="search" value={search} onChange={(e) => setSearch(e.target.value)} disabled={!data} placeholder="Filter by source, ID or text…" />
      </div>

      {!online ? (
        <StateBlock icon="manage_search" title="Device offline">
          The event log is unavailable until the agent reconnects.
        </StateBlock>
      ) : !requested ? (
        <StateBlock icon="manage_search" title="Choose a filter, then load">
          Events are read from the laptop only when you ask. Newest first, up to 200.
        </StateBlock>
      ) : isFetching && !data ? (
        <div className="flex flex-col gap-xs">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-lg bg-surface-container-low" />
          ))}
        </div>
      ) : isError ? (
        <StateBlock icon="error_outline" title="Could not read the event log">
          <p className="text-error">{extractErrorMessage(error)}</p>
          <Button variant="secondary" className="mt-sm" onClick={() => void refetch()}>
            Retry
          </Button>
        </StateBlock>
      ) : shown.length > 0 ? (
        <Card className="flex flex-col divide-y divide-outline-variant/60">
          {shown.map((event, i) => (
            <div key={`${event.time}-${event.id}-${i}`} className="flex flex-col gap-1 px-sm py-2.5">
              <div className="flex items-center gap-sm">
                <StatusPill tone={tone(event.level)} label={event.level ?? "Event"} />
                <span className="min-w-0 flex-1 truncate text-body-sm text-on-surface">{event.provider ?? "Unknown source"}</span>
                <span className="shrink-0 font-mono text-[10px] uppercase text-on-surface-variant">
                  ID {event.id} · {new Date(event.time).toLocaleString()}
                </span>
              </div>
              {event.message && <p className="line-clamp-3 break-words text-body-sm text-on-surface-variant">{event.message}</p>}
            </div>
          ))}
        </Card>
      ) : (
        <StateBlock icon="check_circle" title={data && data.length > 0 ? "No events match your filter" : "No events in this range"} />
      )}
    </div>
  );
}
