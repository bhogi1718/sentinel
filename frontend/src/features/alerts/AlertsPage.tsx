import { useState } from "react";
import type { FormEvent } from "react";
import { extractErrorMessage } from "@/api/client";
import type { Alert, AlertFilter, AlertKind, AlertRule } from "@/api/alerts.api";
import { Icon } from "@/components/ui/Icon";
import { InlineErrorBanner } from "@/components/ui/InlineErrorBanner";
import { Button, Card, Input, PageHeader, SectionLabel, Segmented, StateBlock, StatusPill } from "@/components/ui/kit";
import { useDevices } from "@/features/devices/useDevices";
import { useCurrentOrg } from "@/features/org/useOrg";
import { alertKindDisplay, describeRule, describeValue } from "@/lib/alertDisplay";
import { formatRelativeTime } from "@/lib/time";
import { usePageMeta } from "@/lib/usePageMeta";
import { useAlertActions, useAlertRules, useAlerts } from "./useAlerts";

const FILTERS: { value: AlertFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "all", label: "All" },
];

const FIELD_CLASS =
  "rounded-lg border border-outline-variant bg-surface-container px-3 py-2.5 text-body-sm text-on-surface outline-none focus:border-primary/60 focus:ring-1 focus:ring-primary/30";

const STATE_PILL = {
  FIRING: { tone: "danger", label: "Firing" },
  ACKNOWLEDGED: { tone: "warning", label: "Acknowledged" },
  RESOLVED: { tone: "success", label: "Resolved" },
} as const;

function AlertRow({ alert, canManage, onAcknowledge, busy }: { alert: Alert; canManage: boolean; onAcknowledge: () => void; busy: boolean }) {
  const pill = STATE_PILL[alert.state];
  return (
    <Card className="flex flex-wrap items-center gap-md p-md">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-body-md text-on-surface">{alert.device.name}</span>
        <span className="text-body-sm text-on-surface-variant">
          {describeRule(alert.rule.kind, alert.rule.threshold, alert.rule.forMinutes)}
          {alert.value !== null && <> · reached {describeValue(alert.rule.kind, alert.value)}</>}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">
          {alert.state === "RESOLVED" && alert.resolvedAt
            ? `Resolved ${formatRelativeTime(alert.resolvedAt)}`
            : `Since ${formatRelativeTime(alert.firedAt)}`}
        </span>
      </div>
      <StatusPill tone={pill.tone} label={pill.label} pulse={alert.state === "FIRING"} />
      {canManage && alert.state === "FIRING" && (
        <Button icon="check" onClick={onAcknowledge} disabled={busy}>
          Acknowledge
        </Button>
      )}
    </Card>
  );
}

function RuleRow({
  rule,
  canManage,
  onToggle,
  onDelete,
  busy,
}: {
  rule: AlertRule;
  canManage: boolean;
  onToggle: () => void;
  onDelete: () => void;
  busy: boolean;
}) {
  return (
    <Card className="flex flex-wrap items-center gap-md p-md">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={`text-body-md ${rule.enabled ? "text-on-surface" : "text-on-surface-variant line-through"}`}>
          {describeRule(rule.kind, rule.threshold, rule.forMinutes)}
        </span>
        <span className="text-body-sm text-on-surface-variant">{rule.device ? rule.device.name : "Every laptop"}</span>
      </div>
      {canManage ? (
        <div className="flex gap-sm">
          <Button onClick={onToggle} disabled={busy}>
            {rule.enabled ? "Turn off" : "Turn on"}
          </Button>
          <Button variant="danger" icon="delete" onClick={onDelete} disabled={busy} aria-label="Delete rule" />
        </div>
      ) : (
        <StatusPill tone={rule.enabled ? "success" : "default"} label={rule.enabled ? "On" : "Off"} />
      )}
    </Card>
  );
}

function NewRuleForm({ orgId, onDone }: { orgId: string; onDone: () => void }) {
  const { data: devices } = useDevices(orgId);
  const { createRule } = useAlertActions(orgId);
  const [kind, setKind] = useState<AlertKind>("DISK_OVER");
  const [threshold, setThreshold] = useState("90");
  const [forMinutes, setForMinutes] = useState("5");
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const isOffline = kind === "OFFLINE_FOR";

  function changeKind(next: AlertKind): void {
    setKind(next);
    setThreshold(next === "OFFLINE_FOR" ? "10" : next === "BATTERY_UNDER" ? "20" : "90");
  }

  function submit(e: FormEvent): void {
    e.preventDefault();
    setError(null);
    createRule.mutate(
      { kind, threshold: Number(threshold), forMinutes: Number(forMinutes) || 5, deviceId: deviceId || null },
      { onSuccess: onDone, onError: (err) => setError(extractErrorMessage(err)) },
    );
  }

  return (
    <Card className="p-md">
      <form onSubmit={submit} className="flex flex-col gap-md">
        <div className="grid grid-cols-1 gap-sm sm:grid-cols-2">
          <label className="flex flex-col gap-xs text-body-sm text-on-surface-variant">
            Alert me when
            <select value={kind} onChange={(e) => changeKind(e.target.value as AlertKind)} className={FIELD_CLASS}>
              {(Object.keys(alertKindDisplay) as AlertKind[]).map((key) => (
                <option key={key} value={key}>
                  {key === "OFFLINE_FOR" ? "A laptop is offline" : `${alertKindDisplay[key].label} is ${alertKindDisplay[key].direction}`}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-xs text-body-sm text-on-surface-variant">
            On
            <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className={FIELD_CLASS}>
              <option value="">Every laptop</option>
              {devices?.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-xs text-body-sm text-on-surface-variant">
            {isOffline ? "For at least (minutes)" : "Limit (%)"}
            <Input type="number" min={1} max={isOffline ? 10080 : 100} value={threshold} onChange={(e) => setThreshold(e.target.value)} required />
          </label>
          {!isOffline && (
            <label className="flex flex-col gap-xs text-body-sm text-on-surface-variant">
              Held for (minutes)
              <Input type="number" min={1} max={1440} value={forMinutes} onChange={(e) => setForMinutes(e.target.value)} required />
            </label>
          )}
        </div>
        {error && <div className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-body-sm text-error">{error}</div>}
        <div className="flex justify-end gap-sm">
          <Button type="button" onClick={onDone} disabled={createRule.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={createRule.isPending}>
            {createRule.isPending ? "Saving…" : "Add rule"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function AlertsPage() {
  usePageMeta("Alerts", "Rules that tell you when a laptop needs attention.");
  const { org, can } = useCurrentOrg();
  const canManage = can("alerts:manage");
  const [filter, setFilter] = useState<AlertFilter>("open");
  const [adding, setAdding] = useState(false);

  const alerts = useAlerts(org.id, filter);
  const rules = useAlertRules(org.id);
  const { acknowledge, setEnabled, deleteRule } = useAlertActions(org.id);

  const actionError = acknowledge.error ?? setEnabled.error ?? deleteRule.error;

  return (
    <div className="flex flex-col gap-lg">
      <PageHeader
        title="Alerts"
        subtitle={`Rules checked every minute for ${org.name}. Telegram is told when one fires or clears, if it is connected in Settings.`}
        icon="warning"
      />

      {actionError && (
        <InlineErrorBanner
          message={extractErrorMessage(actionError)}
          onRetry={() => {
            acknowledge.reset();
            setEnabled.reset();
            deleteRule.reset();
          }}
        />
      )}

      <section className="flex flex-col gap-sm">
        <SectionLabel trailing={<Segmented options={FILTERS} value={filter} onChange={setFilter} />}>Alerts</SectionLabel>
        {alerts.isError ? (
          <InlineErrorBanner message={extractErrorMessage(alerts.error)} onRetry={() => void alerts.refetch()} />
        ) : alerts.isLoading ? (
          <p className="px-xs text-body-sm text-on-surface-variant">Loading…</p>
        ) : alerts.data && alerts.data.length > 0 ? (
          alerts.data.map((alert) => (
            <AlertRow
              key={alert.id}
              alert={alert}
              canManage={canManage}
              busy={acknowledge.isPending}
              onAcknowledge={() => acknowledge.mutate(alert.id)}
            />
          ))
        ) : (
          <StateBlock icon="check_circle" title={filter === "open" ? "Nothing needs attention" : "No alerts here"}>
            {rules.data && rules.data.length === 0 ? "Add a rule below to be told when a laptop's disk fills up or it goes offline." : undefined}
          </StateBlock>
        )}
      </section>

      <section className="flex flex-col gap-sm">
        <SectionLabel
          trailing={
            canManage && !adding ? (
              <Button icon="add" onClick={() => setAdding(true)}>
                Add rule
              </Button>
            ) : undefined
          }
        >
          Rules
        </SectionLabel>
        {adding && <NewRuleForm orgId={org.id} onDone={() => setAdding(false)} />}
        {rules.isError ? (
          <InlineErrorBanner message={extractErrorMessage(rules.error)} onRetry={() => void rules.refetch()} />
        ) : rules.data && rules.data.length > 0 ? (
          rules.data.map((rule) => (
            <RuleRow
              key={rule.id}
              rule={rule}
              canManage={canManage}
              busy={setEnabled.isPending || deleteRule.isPending}
              onToggle={() => setEnabled.mutate({ ruleId: rule.id, enabled: !rule.enabled })}
              onDelete={() => deleteRule.mutate(rule.id)}
            />
          ))
        ) : (
          !rules.isLoading &&
          !adding && (
            <p className="flex items-center gap-sm px-xs text-body-sm text-on-surface-variant">
              <Icon name="notifications" size={16} />
              No rules yet.
            </p>
          )
        )}
      </section>
    </div>
  );
}
