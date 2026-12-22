import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { extractErrorMessage } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { authApi } from "@/api/auth.api";
import { settingsApi } from "@/api/settings.api";
import { Icon } from "@/components/ui/Icon";
import { Button, Card, PageHeader, SectionLabel, Segmented, StatusPill } from "@/components/ui/kit";
import { useAuth } from "@/features/auth/useAuth";
import { useCurrentOrg, useMembers } from "@/features/org/useOrg";
import { useTheme } from "@/lib/theme";
import type { ThemeMode } from "@/lib/theme";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import { TwoFactorDialog } from "./TwoFactorDialog";
import { ConnectTelegramDialog } from "./ConnectTelegramDialog";
import { ConnectWebhookDialog } from "./ConnectWebhookDialog";
import { EmailPreferencesCard } from "./EmailPreferencesCard";
import { PushCard } from "./PushCard";
import { InviteDialog } from "./InviteDialog";
import { MembersList } from "./MembersList";
import { PendingInvites } from "./PendingInvites";

const ROLE_LABEL = { OWNER: "Owner", ADMIN: "Admin", VIEWER: "Viewer" } as const;

export function SettingsPage() {
  const { user, logout } = useAuth();
  const { org, can } = useCurrentOrg();
  const canManageSettings = can("settings:manage");
  const canManageMembers = can("members:manage");
  const integrationsKey = queryKeys.integrations(org.id);
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const queryClient = useQueryClient();
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [twoFactorOpen, setTwoFactorOpen] = useState(false);
  const twoFactor = useQuery({ queryKey: queryKeys.twoFactor, queryFn: () => authApi.twoFactorStatus(), enabled: !org.isDemo });
  const [connectTelegramOpen, setConnectTelegramOpen] = useState(false);
  const [connectWebhookOpen, setConnectWebhookOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const { data: integrations } = useQuery({
    queryKey: integrationsKey,
    queryFn: () => settingsApi.getIntegrationStatus(org.id),
  });
  const { data: members } = useMembers(org.id, can("members:view"));
  const telegramConnected = integrations?.telegram.connected ?? false;

  const webhook = integrations?.webhook;
  const disconnectWebhookMutation = useMutation({
    mutationFn: () => settingsApi.disconnectWebhook(org.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: integrationsKey }),
  });

  const email = integrations?.email;
  const emailMutation = useMutation({
    mutationFn: (enabled: boolean) => settingsApi.setEmailAlerts(org.id, enabled),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: integrationsKey }),
  });

  const disconnectMutation = useMutation({
    mutationFn: () => settingsApi.disconnectTelegram(org.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: integrationsKey }),
  });

  function handleTelegramConnected(): void {
    setConnectTelegramOpen(false);
    void queryClient.invalidateQueries({ queryKey: integrationsKey });
  }

  function handlePasswordChanged(): void {
    setChangePasswordOpen(false);
    void logout();
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-lg">
      <PageHeader title="Settings" subtitle={`Your account and ${org.name}`} icon="settings" />

      {/* Account */}
      <section className="flex flex-col gap-sm">
        <SectionLabel>Account</SectionLabel>
        <Card className="flex flex-col">
          <div className="flex items-center gap-md p-md">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Icon name="person" size={22} />
            </div>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-body-md text-on-surface">{user?.email}</span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-on-surface-variant">
                {ROLE_LABEL[org.role]} of {org.name}
              </span>
            </div>
          </div>
          {!org.isDemo && (
            <button
              type="button"
              onClick={() => setChangePasswordOpen(true)}
              className="flex items-center gap-sm border-t border-outline-variant px-md py-sm text-body-sm text-on-surface transition-colors hover:bg-surface-container/60"
            >
              <Icon name="key" size={18} className="text-primary" />
              Change password
              <Icon name="chevron_right" size={18} className="ml-auto text-on-surface-variant" />
            </button>
          )}
          {!org.isDemo && (
            <button
              type="button"
              onClick={() => setTwoFactorOpen(true)}
              className="flex items-center gap-sm border-t border-outline-variant px-md py-sm text-body-sm text-on-surface transition-colors hover:bg-surface-container/60"
            >
              <Icon name="shield" size={18} className="text-primary" />
              Two-factor sign-in
              <span className="ml-auto font-mono text-[10px] uppercase tracking-widest text-on-surface-variant">
                {twoFactor.data?.enabled ? "On" : "Off"}
              </span>
              <Icon name="chevron_right" size={18} className="text-on-surface-variant" />
            </button>
          )}
        </Card>
      </section>

      {/* Organization */}
      <section className="flex flex-col gap-sm">
        <SectionLabel trailing={<StatusPill tone="primary" label={ROLE_LABEL[org.role]} />}>Organization</SectionLabel>
        <Card className="flex flex-col">
          <div className="flex items-center gap-md p-md">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Icon name="apartment" size={22} />
            </div>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-body-md text-on-surface">{org.name}</span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-on-surface-variant">
                {members ? `${members.length} member${members.length === 1 ? "" : "s"}` : org.slug}
              </span>
            </div>
            {canManageMembers && (
              <Button variant="secondary" icon="add" className="ml-auto" onClick={() => setInviteOpen(true)}>
                Invite
              </Button>
            )}
          </div>
          {members && members.length > 0 && (
            <MembersList org={org} members={members} currentUserId={user?.id} canManage={canManageMembers} />
          )}
          {canManageMembers && <PendingInvites orgId={org.id} />}
        </Card>
        {canManageMembers && <InviteDialog orgId={org.id} open={inviteOpen} onClose={() => setInviteOpen(false)} />}
      </section>

      {/* Integrations */}
      <section className="flex flex-col gap-sm">
        <SectionLabel>Integrations</SectionLabel>
        <Card className="flex flex-col gap-sm p-md">
          <div className="flex items-center justify-between gap-sm">
            <div className="flex items-center gap-md">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon name="send" size={20} />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-body-md text-on-surface">Telegram Alerts</span>
                <StatusPill tone={telegramConnected ? "success" : "default"} label={telegramConnected ? "Connected" : "Not connected"} />
              </div>
            </div>
            {!canManageSettings ? null : telegramConnected ? (
              <Button variant="danger" disabled={disconnectMutation.isPending} onClick={() => disconnectMutation.mutate()}>
                {disconnectMutation.isPending ? "…" : "Disconnect"}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setConnectTelegramOpen(true)}>
                Connect
              </Button>
            )}
          </div>
          {disconnectMutation.isError && <p className="text-body-sm text-error">{extractErrorMessage(disconnectMutation.error)}</p>}
        </Card>
        <Card className="flex flex-col gap-sm p-md">
          <div className="flex items-center justify-between gap-sm">
            <div className="flex items-center gap-md">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon name="language" size={20} />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-body-md text-on-surface">Webhook (Discord, Slack…)</span>
                <StatusPill
                  tone={webhook?.connected ? "success" : "default"}
                  label={webhook?.connected ? `Connected · ${webhook.kind === "discord" ? "Discord" : webhook.host}` : "Not connected"}
                />
              </div>
            </div>
            {!canManageSettings ? null : webhook?.connected ? (
              <Button variant="danger" disabled={disconnectWebhookMutation.isPending} onClick={() => disconnectWebhookMutation.mutate()}>
                {disconnectWebhookMutation.isPending ? "…" : "Disconnect"}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setConnectWebhookOpen(true)}>
                Connect
              </Button>
            )}
          </div>
          {disconnectWebhookMutation.isError && (
            <p className="text-body-sm text-error">{extractErrorMessage(disconnectWebhookMutation.error)}</p>
          )}
        </Card>
        <Card className="flex flex-col gap-sm p-md">
          <div className="flex items-center justify-between gap-sm">
            <div className="flex items-center gap-md">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon name="alternate_email" size={20} />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-body-md text-on-surface">Email</span>
                <StatusPill
                  tone={email?.enabled ? "success" : "default"}
                  label={!email?.available ? "Not set up on this server" : email.enabled ? "On" : "Off"}
                />
              </div>
            </div>
            {canManageSettings && email?.available && (
              <Button
                variant={email.enabled ? "danger" : "primary"}
                disabled={emailMutation.isPending}
                onClick={() => emailMutation.mutate(!email.enabled)}
              >
                {emailMutation.isPending ? "…" : email.enabled ? "Turn off" : "Turn on"}
              </Button>
            )}
          </div>
          {email?.available && (
            <p className="text-body-sm text-on-surface-variant">
              Alerts go to the Owners and Admins who confirmed their email address ({email.recipients} now).
            </p>
          )}
          {emailMutation.isError && <p className="text-body-sm text-error">{extractErrorMessage(emailMutation.error)}</p>}
        </Card>
        {email?.available && !org.isDemo && <EmailPreferencesCard orgId={org.id} />}
        {!org.isDemo && <PushCard />}
      </section>

      {/* Appearance */}
      <section className="flex flex-col gap-sm">
        <SectionLabel>Appearance</SectionLabel>
        <Card className="flex items-center justify-between gap-md p-md">
          <span className="text-body-md text-on-surface">Theme</span>
          <Segmented<ThemeMode>
            value={themeMode}
            onChange={setThemeMode}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
              { value: "system", label: "Auto" },
            ]}
          />
        </Card>
      </section>

      {/* Session */}
      <section className="flex flex-col gap-sm">
        <SectionLabel>Session</SectionLabel>
        <Card className="flex items-center justify-between p-md">
          <div className="flex items-center gap-md">
            <Icon name="public" size={20} className="text-on-surface-variant" />
            <div className="flex flex-col">
              <span className="text-body-md text-on-surface">This browser</span>
              <span className="font-mono text-[10px] uppercase tracking-wider text-primary">Current session</span>
            </div>
          </div>
          <Button variant="danger" icon="logout" onClick={() => void logout()}>
            Log out
          </Button>
        </Card>
      </section>

      <div className="flex items-center justify-center gap-sm pt-sm font-mono text-[10px] uppercase tracking-widest text-on-surface-variant/50">
        <span>Sentinel v0.1.0</span>
        <span>·</span>
        <span>{org.name}</span>
      </div>

      {twoFactorOpen && <TwoFactorDialog open onClose={() => setTwoFactorOpen(false)} status={twoFactor.data} />}
      <ChangePasswordDialog open={changePasswordOpen} onClose={() => setChangePasswordOpen(false)} onChanged={handlePasswordChanged} />
      {connectWebhookOpen && (
        <ConnectWebhookDialog
          orgId={org.id}
          onClose={() => setConnectWebhookOpen(false)}
          onConnected={() => {
            setConnectWebhookOpen(false);
            void queryClient.invalidateQueries({ queryKey: integrationsKey });
          }}
        />
      )}
      <ConnectTelegramDialog orgId={org.id} open={connectTelegramOpen} onClose={() => setConnectTelegramOpen(false)} onConnected={handleTelegramConnected} />
    </div>
  );
}
