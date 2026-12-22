import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { extractErrorMessage } from "@/api/client";
import { settingsApi } from "@/api/settings.api";
import type { NotificationPreferences } from "@/api/settings.api";
import { Button, Card } from "@/components/ui/kit";

const toTime = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const toMinute = (time: string): number => {
  const [h, m] = time.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/// One person's own email settings for this organization: an on/off switch
/// and optional quiet hours in their own time zone.
export function EmailPreferencesCard({ orgId }: { orgId: string }) {
  const queryClient = useQueryClient();
  const key = ["org", orgId, "my-notifications"] as const;
  const { data } = useQuery({ queryKey: key, queryFn: () => settingsApi.getMyNotifications(orgId) });

  const [enabled, setEnabled] = useState(true);
  const [quiet, setQuiet] = useState(false);
  const [start, setStart] = useState("22:00");
  const [end, setEnd] = useState("07:00");

  // Show what is saved once it arrives.
  useEffect(() => {
    if (!data) return;
    setEnabled(data.emailAlerts);
    setQuiet(data.quietHours !== null);
    if (data.quietHours) {
      setStart(toTime(data.quietHours.startMinute));
      setEnd(toTime(data.quietHours.endMinute));
    }
  }, [data]);

  const save = useMutation({
    mutationFn: () => {
      const prefs: NotificationPreferences = {
        emailAlerts: enabled,
        quietHours: quiet
          ? { startMinute: toMinute(start), endMinute: toMinute(end), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
          : null,
      };
      return settingsApi.setMyNotifications(orgId, prefs);
    },
    onSuccess: (saved) => queryClient.setQueryData(key, saved),
  });

  return (
    <Card className="flex flex-col gap-sm p-md">
      <span className="text-body-md text-on-surface">Your email alerts</span>
      <label className="flex items-center gap-sm text-body-sm text-on-surface">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Email me when this organization sends an alert
      </label>
      <label className="flex items-center gap-sm text-body-sm text-on-surface">
        <input type="checkbox" checked={quiet} disabled={!enabled} onChange={(e) => setQuiet(e.target.checked)} />
        Quiet hours
      </label>
      {quiet && enabled && (
        <div className="flex flex-wrap items-center gap-sm text-body-sm text-on-surface-variant">
          <input type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-label="Quiet hours start" className="rounded-lg border border-outline-variant bg-surface-container-low px-2 py-1 text-on-surface" />
          to
          <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-label="Quiet hours end" className="rounded-lg border border-outline-variant bg-surface-container-low px-2 py-1 text-on-surface" />
          <span>({Intl.DateTimeFormat().resolvedOptions().timeZone}). Alerts in this window are not emailed; they still show in the console.</span>
        </div>
      )}
      <div className="flex items-center gap-sm">
        <Button variant="primary" disabled={save.isPending || !data} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        {save.isSuccess && <span className="text-body-sm text-success">Saved</span>}
        {save.isError && <span className="text-body-sm text-error">{extractErrorMessage(save.error)}</span>}
      </div>
    </Card>
  );
}
