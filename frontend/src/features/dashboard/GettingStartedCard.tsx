import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { queryKeys } from "@/api/queryKeys";
import { settingsApi } from "@/api/settings.api";
import { Icon } from "@/components/ui/Icon";
import { Button, Card } from "@/components/ui/kit";
import { useAlertRules } from "@/features/alerts/useAlerts";
import { useMembers, useCurrentOrg } from "@/features/org/useOrg";
import { routes } from "@/lib/routes";

interface Step {
  label: string;
  hint: string;
  done: boolean;
  action: { label: string; to?: string; onClick?: () => void };
}

const dismissedKey = (orgId: string) => `sentinel-getting-started-dismissed-${orgId}`;

/// A short first-run checklist for whoever runs the organization: add a
/// laptop, set an alert, connect somewhere to hear about it, invite a
/// colleague. It disappears when everything is done, or when dismissed.
export function GettingStartedCard({ deviceCount, onAddDevice }: { deviceCount: number | undefined; onAddDevice: () => void }) {
  const { org } = useCurrentOrg();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissedKey(org.id)) === "1");
  const rules = useAlertRules(org.id);
  const members = useMembers(org.id, true);
  const integrations = useQuery({ queryKey: queryKeys.integrations(org.id), queryFn: () => settingsApi.getIntegrationStatus(org.id) });

  if (dismissed || org.isDemo) return null;
  // Wait until everything is known, or the card flashes steps as undone.
  if (deviceCount === undefined || !rules.data || !members.data || !integrations.data) return null;

  const channel = integrations.data;
  const steps: Step[] = [
    {
      label: "Add your first laptop",
      hint: "Pair it with a short code and install the agent.",
      done: deviceCount > 0,
      action: { label: "Add a device", onClick: onAddDevice },
    },
    {
      label: "Set an alert",
      hint: "For example, when a disk is nearly full or a laptop goes offline.",
      done: rules.data.length > 0,
      action: { label: "Open alerts", to: routes.alerts(org.id) },
    },
    {
      label: "Choose where to hear about it",
      hint: "Telegram, Discord or Slack, email, or your phone.",
      done: channel.telegram.connected || channel.webhook.connected || channel.email.enabled,
      action: { label: "Open settings", to: routes.settings(org.id) },
    },
    {
      label: "Invite a colleague",
      hint: "So there is someone else who can see what you see.",
      done: members.data.length > 1,
      action: { label: "Open team", to: routes.team(org.id) },
    },
  ];

  const remaining = steps.filter((s) => !s.done);
  if (remaining.length === 0) return null;
  const next = remaining[0];

  function dismiss(): void {
    localStorage.setItem(dismissedKey(org.id), "1");
    setDismissed(true);
  }

  return (
    <Card className="flex flex-col gap-sm p-md">
      <div className="flex items-center justify-between gap-sm">
        <div className="flex flex-col">
          <span className="text-body-md text-on-surface">Getting started</span>
          <span className="text-body-sm text-on-surface-variant">
            {steps.length - remaining.length} of {steps.length} done
          </span>
        </div>
        <button type="button" onClick={dismiss} className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant hover:text-on-surface">
          Dismiss
        </button>
      </div>
      <ul className="flex flex-col gap-xs">
        {steps.map((step) => (
          <li key={step.label} className="flex items-start gap-sm">
            <Icon name={step.done ? "check_circle" : "schedule"} size={18} className={step.done ? "mt-0.5 text-success" : "mt-0.5 text-on-surface-variant"} />
            <div className="flex flex-col">
              <span className={step.done ? "text-body-sm text-on-surface-variant line-through" : "text-body-sm text-on-surface"}>{step.label}</span>
              {!step.done && <span className="text-body-sm text-on-surface-variant">{step.hint}</span>}
            </div>
          </li>
        ))}
      </ul>
      {next.action.to ? (
        <Link to={next.action.to} className="self-start">
          <Button variant="primary">{next.action.label}</Button>
        </Link>
      ) : (
        <Button variant="primary" icon="add" className="self-start" onClick={next.action.onClick}>
          {next.action.label}
        </Button>
      )}
    </Card>
  );
}
