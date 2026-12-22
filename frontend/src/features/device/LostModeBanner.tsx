import { useState } from "react";
import type { FormEvent } from "react";
import { extractErrorMessage } from "@/api/client";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { Button, Input } from "@/components/ui/kit";
import { useCurrentDevice } from "@/features/devices/DeviceContext";
import { useDeviceLocation, useLostMode } from "@/features/devices/useDevices";
import { useCan } from "@/features/org/useOrg";
import { formatRelativeTime } from "@/lib/time";

/// "Mark as missing" for Owners and Admins, and the red notice while it is
/// on. A missing laptop is locked, shows the message to whoever uses it, and
/// the organization is alerted when it next comes online.
export function LostModeBanner() {
  const { ref, device } = useCurrentDevice();
  const canManage = useCan("devices:manage");
  const { markLost, markFound } = useLostMode(ref);
  const [askLost, setAskLost] = useState(false);
  const [askFound, setAskFound] = useState(false);
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [trackLocation, setTrackLocation] = useState(true);
  const lost = device.lostAt !== null;
  const location = useDeviceLocation(ref, lost && device.lostTrackLocation && canManage);
  const latest = location.data?.points[0];
  const lastFix = location.data?.points.find((point) => point.latitude !== null && point.longitude !== null);

  function submit(e: FormEvent): void {
    e.preventDefault();
    if (contact.trim() === "") return;
    markLost.mutate({ message: message.trim(), contact: contact.trim(), trackLocation }, { onSuccess: () => setAskLost(false) });
  }

  if (!lost) {
    if (!canManage) return null;
    return (
      <>
        <div>
          <button
            type="button"
            onClick={() => {
              markLost.reset();
              setAskLost(true);
            }}
            className="flex items-center gap-1 font-mono text-label-mono uppercase tracking-wider text-on-surface-variant hover:text-error"
          >
            <Icon name="warning" size={14} />
            Lost or stolen?
          </button>
        </div>
        <Dialog
          open={askLost}
          onClose={() => setAskLost(false)}
          dismissible={!markLost.isPending}
          title={`Mark ${device.name} as missing?`}
          icon="warning"
          tone="danger"
          description="It locks, and anyone who uses it sees your message. It stays locked and re-locks every few minutes until you mark it found. If it is off, this applies the next time it connects, and you are alerted then."
        >
          <form onSubmit={submit} className="mt-sm flex flex-col gap-sm" noValidate>
            <label htmlFor="lost-contact" className="ml-1 font-mono text-label-mono uppercase text-on-surface-variant">
              How a finder can reach you
            </label>
            <Input id="lost-contact" icon="alternate_email" value={contact} maxLength={120} placeholder="Phone or email" onChange={(e) => setContact(e.target.value)} />
            <label htmlFor="lost-message" className="ml-1 font-mono text-label-mono uppercase text-on-surface-variant">
              Message (optional)
            </label>
            <Input id="lost-message" icon="edit" value={message} maxLength={300} placeholder="Reward offered, please call." onChange={(e) => setMessage(e.target.value)} />
            <label className="flex items-start gap-sm text-body-sm text-on-surface">
              <input type="checkbox" className="mt-1" checked={trackLocation} onChange={(e) => setTrackLocation(e.target.checked)} />
              <span>
                Also show where it is while it is missing
                <span className="block text-on-surface-variant">
                  The laptop reports its position every few minutes (from Wi-Fi, IP or GPS), but only if it was set up to allow it (<code>allow_location</code> in its agent.toml). Reports are deleted when you mark it found.
                </span>
              </span>
            </label>
            {markLost.isError && <p className="text-body-sm text-error">{extractErrorMessage(markLost.error)}</p>}
            <div className="mt-sm flex justify-end gap-sm">
              <Button type="button" variant="ghost" onClick={() => setAskLost(false)} disabled={markLost.isPending}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" icon={markLost.isPending ? "sync" : "lock"} disabled={contact.trim() === "" || markLost.isPending}>
                {markLost.isPending ? "Saving…" : "Mark as missing"}
              </Button>
            </div>
          </form>
        </Dialog>
      </>
    );
  }

  return (
    <>
      <div role="status" className="flex flex-wrap items-center justify-between gap-sm rounded-lg border border-error/40 bg-error/10 px-md py-sm">
        <div className="flex min-w-0 items-start gap-sm text-body-sm text-on-surface">
          <Icon name="warning" size={18} className="mt-0.5 shrink-0 text-error" />
          <div className="min-w-0">
            <p className="font-medium">Marked as missing {formatRelativeTime(device.lostAt)}</p>
            <p className="text-on-surface-variant">
              {device.isOnline ? "Locked, showing your message." : "Offline: it will lock and show your message when it connects, and you will be alerted."}
              {device.lostContact ? ` Contact shown: ${device.lostContact}` : ""}
            </p>
          </div>
        </div>
        {canManage && (
          <Button variant="secondary" icon="check_circle" onClick={() => setAskFound(true)}>
            Mark as found
          </Button>
        )}
      </div>
      {canManage && device.lostTrackLocation && (
        <div className="flex items-start gap-sm rounded-lg border border-outline-variant bg-surface-container-low px-md py-sm text-body-sm text-on-surface">
          <Icon name="location_on" size={18} className="mt-0.5 shrink-0 text-primary" />
          <div className="min-w-0">
            {lastFix && lastFix.latitude !== null && lastFix.longitude !== null ? (
              <>
                <p className="font-medium">
                  Last position {formatRelativeTime(lastFix.capturedAt)}: {lastFix.latitude.toFixed(5)}, {lastFix.longitude.toFixed(5)}
                  {lastFix.accuracyMeters ? ` (within about ${lastFix.accuracyMeters} m` : ""}
                  {lastFix.accuracyMeters && lastFix.source ? `, ${lastFix.source})` : lastFix.accuracyMeters ? ")" : ""}
                </p>
                <a
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                  href={`https://www.openstreetmap.org/?mlat=${lastFix.latitude}&mlon=${lastFix.longitude}#map=16/${lastFix.latitude}/${lastFix.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open on a map <Icon name="open_in_new" size={14} />
                </a>
              </>
            ) : (
              <p className="font-medium">No position yet.</p>
            )}
            {latest?.error && (
              <p className="text-on-surface-variant">
                Latest attempt {formatRelativeTime(latest.capturedAt)} failed: {latest.error}
              </p>
            )}
            {!latest && (
              <p className="text-on-surface-variant">
                The laptop reports when it is online. It needs this version of the agent, <code>allow_location = true</code> in its agent.toml, and Windows Location turned on.
              </p>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={askFound}
        title={`Mark ${device.name} as found?`}
        description="It stops re-locking and the message goes away. The change is recorded in the audit log."
        confirmLabel="Mark as found"
        icon="check_circle"
        isConfirming={markFound.isPending}
        errorMessage={markFound.isError ? extractErrorMessage(markFound.error) : null}
        onConfirm={() => markFound.mutate(undefined, { onSuccess: () => setAskFound(false) })}
        onCancel={() => setAskFound(false)}
      />
    </>
  );
}
