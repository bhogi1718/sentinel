import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { agentUpdateApi } from "@/api/agentUpdate.api";
import { extractErrorMessage } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Icon } from "@/components/ui/Icon";
import { useCurrentDevice } from "@/features/devices/DeviceContext";
import { useCan } from "@/features/org/useOrg";

/// A small "update available" chip beside the agent version, shown only when
/// the server has a newer signed release for this laptop. Admins can start
/// the update; the agent checks the signature itself before installing.
export function AgentUpdate() {
  const { ref, device } = useCurrentDevice();
  const canManage = useCan("devices:manage");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: queryKeys.agentUpdate(device.id),
    queryFn: () => agentUpdateApi.status(ref),
    staleTime: 5 * 60_000,
  });

  const update = useMutation({
    mutationFn: () => agentUpdateApi.update(ref),
    onSuccess: (version) => {
      setOpen(false);
      setStarted(version);
      // The laptop reconnects as the new version in a minute or so.
      void queryClient.invalidateQueries({ queryKey: queryKeys.device(device.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentUpdate(device.id) });
    },
  });

  if (started) {
    return (
      <span className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-primary">
        <Icon name="download" size={14} />
        Installing v{started}, reconnecting
      </span>
    );
  }
  if (!data?.updateAvailable || !data.latestVersion) return null;

  return (
    <>
      {canManage && device.isOnline ? (
        <button
          type="button"
          onClick={() => {
            update.reset();
            setOpen(true);
          }}
          className="flex items-center gap-1 rounded-md bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-primary hover:bg-primary/25"
        >
          <Icon name="download" size={14} />
          Update to v{data.latestVersion}
        </button>
      ) : (
        <span className="font-mono text-[10px] uppercase tracking-wider text-primary">Update available: v{data.latestVersion}</span>
      )}
      <ConfirmDialog
        open={open}
        title={`Update the agent to v${data.latestVersion}?`}
        description={`${device.name} downloads the signed update, checks it, and restarts its Sentinel service. It goes offline for about a minute. The update is recorded in the audit log.`}
        confirmLabel="Update"
        icon="download"
        isConfirming={update.isPending}
        errorMessage={update.isError ? extractErrorMessage(update.error) : null}
        onConfirm={() => update.mutate()}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
