import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { extractErrorMessage } from "@/api/client";
import { pushApi } from "@/api/push.api";
import { Icon } from "@/components/ui/Icon";
import { Button, Card, StatusPill } from "@/components/ui/kit";
import { currentSubscription, disablePush, enablePush, pushSupported } from "@/lib/webPush";

/// Alerts on this phone or browser. Per person and per device: it covers
/// every organization the person is an Owner or Admin of.
export function PushCard() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: ["push", "status"], queryFn: () => pushApi.status() });
  const here = useQuery({ queryKey: ["push", "this-browser"], queryFn: async () => (await currentSubscription()) !== null });

  const toggle = useMutation({
    mutationFn: async () => {
      if (here.data) await disablePush();
      else await enablePush(status.data?.publicKey ?? "");
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["push"] }),
  });

  if (!status.data?.publicKey) return null;
  const supported = pushSupported();

  return (
    <Card className="flex flex-col gap-sm p-md">
      <div className="flex items-center justify-between gap-sm">
        <div className="flex items-center gap-md">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon name="smartphone" size={20} />
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-body-md text-on-surface">Phone and browser</span>
            <StatusPill tone={here.data ? "success" : "default"} label={here.data ? "On for this device" : "Off for this device"} />
          </div>
        </div>
        {supported && (
          <Button variant={here.data ? "danger" : "primary"} disabled={toggle.isPending || here.isLoading} onClick={() => toggle.mutate()}>
            {toggle.isPending ? "…" : here.data ? "Turn off" : "Turn on"}
          </Button>
        )}
      </div>
      <p className="text-body-sm text-on-surface-variant">
        {supported
          ? `Alerts arrive as notifications, outside your quiet hours (${status.data.devices} device${status.data.devices === 1 ? "" : "s"} subscribed).`
          : "This browser can't show notifications. On an iPhone, add Sentinel to the Home Screen first (Share, then Add to Home Screen), then open it from there."}
      </p>
      {toggle.isError && <p className="text-body-sm text-error">{extractErrorMessage(toggle.error)}</p>}
    </Card>
  );
}
