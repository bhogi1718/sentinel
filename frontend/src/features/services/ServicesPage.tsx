import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { extractErrorMessage } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { servicesApi } from "@/api/services.api";
import type { ServiceAction, WindowsService } from "@/api/services.api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Icon } from "@/components/ui/Icon";
import { Button, Card, Input, PageHeader, Segmented, StateBlock, StatusPill } from "@/components/ui/kit";
import { useCurrentDevice } from "@/features/devices/DeviceContext";
import { useCan } from "@/features/org/useOrg";

type StateFilter = "all" | "running" | "stopped";

const ACTION_TEXT: Record<ServiceAction, { verb: string; title: string }> = {
  start: { verb: "Start", title: "Start" },
  stop: { verb: "Stop", title: "Stop" },
  restart: { verb: "Restart", title: "Restart" },
};

export function ServicesPage() {
  const { ref, device } = useCurrentDevice();
  const canManage = useCan("services:manage");
  const online = device.isOnline;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StateFilter>("all");
  const [pending, setPending] = useState<{ service: WindowsService; action: ServiceAction } | null>(null);

  const { data, isFetching, isError, error, refetch, isFetched } = useQuery({
    queryKey: queryKeys.services(ref.deviceId),
    queryFn: () => servicesApi.list(ref),
    enabled: false,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (online && !isFetched) void refetch();
  }, [online, isFetched, refetch]);

  const control = useMutation({
    mutationFn: ({ service, action }: { service: WindowsService; action: ServiceAction }) =>
      servicesApi.control(ref, service.name, action),
    onSuccess: () => {
      setPending(null);
      void refetch();
    },
  });

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data ?? [])
      .filter((s) => (filter === "running" ? s.state === "Running" : filter === "stopped" ? s.state !== "Running" : true))
      .filter((s) => term === "" || s.name.toLowerCase().includes(term) || (s.displayName ?? "").toLowerCase().includes(term))
      .sort((a, b) => (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name));
  }, [data, search, filter]);

  function ask(service: WindowsService, action: ServiceAction): void {
    control.reset();
    setPending({ service, action });
  }

  return (
    <div className="flex flex-col gap-md">
      <PageHeader
        title="Services"
        subtitle={data ? `${data.length} Windows services` : "Windows services on this laptop"}
        icon="settings"
        trailing={
          <Button variant="secondary" icon="sync" disabled={!online || isFetching} onClick={() => void refetch()} aria-label="Refresh service list">
            Refresh
          </Button>
        }
      />

      <div className="flex flex-col gap-sm sm:flex-row sm:items-center">
        <Input icon="search" value={search} onChange={(e) => setSearch(e.target.value)} disabled={!data} placeholder="Filter by name…" className="flex-1" />
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "running", label: "Running" },
            { value: "stopped", label: "Stopped" },
          ]}
          className="sm:w-72"
        />
      </div>

      {!online ? (
        <StateBlock icon="settings" title="Device offline">
          Services are unavailable until the agent reconnects.
        </StateBlock>
      ) : isFetching && !data ? (
        <div className="flex flex-col gap-xs">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-surface-container-low" />
          ))}
        </div>
      ) : isError ? (
        <StateBlock icon="error_outline" title="Could not load services">
          <p className="text-error">{extractErrorMessage(error)}</p>
          <Button variant="secondary" className="mt-sm" onClick={() => void refetch()}>
            Retry
          </Button>
        </StateBlock>
      ) : shown.length > 0 ? (
        <Card className="flex flex-col divide-y divide-outline-variant/60">
          {shown.map((service) => {
            const running = service.state === "Running";
            return (
              <div key={service.name} className="flex items-center gap-sm px-sm py-2.5">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-body-sm text-on-surface">{service.displayName ?? service.name}</span>
                  <span className="truncate font-mono text-[10px] uppercase text-on-surface-variant">
                    {service.name}
                    {service.startType ? ` · ${service.startType}` : ""}
                  </span>
                </div>
                <StatusPill tone={running ? "success" : "default"} label={service.state} />
                {canManage && (
                  <div className="flex shrink-0 gap-1">
                    {!running && (
                      <button type="button" onClick={() => ask(service, "start")} aria-label={`Start ${service.name}`} title="Start" className="flex h-8 w-8 items-center justify-center rounded-lg text-on-surface-variant hover:bg-primary/10 hover:text-primary">
                        <Icon name="play_arrow" size={16} />
                      </button>
                    )}
                    {running && (
                      <>
                        <button type="button" onClick={() => ask(service, "restart")} aria-label={`Restart ${service.name}`} title="Restart" className="flex h-8 w-8 items-center justify-center rounded-lg text-on-surface-variant hover:bg-primary/10 hover:text-primary">
                          <Icon name="restart_alt" size={16} />
                        </button>
                        <button type="button" onClick={() => ask(service, "stop")} aria-label={`Stop ${service.name}`} title="Stop" className="flex h-8 w-8 items-center justify-center rounded-lg text-on-surface-variant hover:bg-error/10 hover:text-error">
                          <Icon name="stop" size={16} />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      ) : (
        <StateBlock icon="settings" title={data ? "No services match your filter" : "No service data yet"} />
      )}

      <ConfirmDialog
        open={pending !== null}
        title={pending ? `${ACTION_TEXT[pending.action].title} "${pending.service.displayName ?? pending.service.name}"?` : ""}
        description={
          pending
            ? `This will ${pending.action} the ${pending.service.name} service on ${device.name}. The action is recorded in the audit log.`
            : ""
        }
        confirmLabel={pending ? ACTION_TEXT[pending.action].verb : "Confirm"}
        icon={pending?.action === "start" ? "play_arrow" : pending?.action === "stop" ? "stop" : "restart_alt"}
        danger={pending?.action !== "start"}
        isConfirming={control.isPending}
        errorMessage={control.isError ? extractErrorMessage(control.error) : null}
        onConfirm={() => pending && control.mutate(pending)}
        onCancel={() => {
          setPending(null);
          control.reset();
        }}
      />
    </div>
  );
}
