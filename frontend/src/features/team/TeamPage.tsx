import { useState } from "react";
import { Button, Card, PageHeader, StatusPill } from "@/components/ui/kit";
import { useAuth } from "@/features/auth/useAuth";
import { useCurrentOrg, useMembers } from "@/features/org/useOrg";
import { InviteDialog } from "@/features/settings/InviteDialog";
import { MembersList } from "@/features/settings/MembersList";
import { PendingInvites } from "@/features/settings/PendingInvites";

const ROLE_LABEL = { OWNER: "Owner", ADMIN: "Admin", VIEWER: "Viewer" } as const;

/// Who is in the organization, what each of them can do, and who has been
/// invited. Owners invite people and change roles; everyone else just sees.
export function TeamPage() {
  const { user } = useAuth();
  const { org, can } = useCurrentOrg();
  const canManage = can("members:manage");
  const { data: members } = useMembers(org.id, can("members:view"));
  const [inviteOpen, setInviteOpen] = useState(false);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-gutter">
      <PageHeader
        title="Team"
        subtitle={members ? `${members.length} member${members.length === 1 ? "" : "s"} in ${org.name}` : org.name}
        icon="group"
        trailing={
          canManage ? (
            <Button variant="primary" icon="add" onClick={() => setInviteOpen(true)}>
              Invite
            </Button>
          ) : (
            <StatusPill tone="primary" label={ROLE_LABEL[org.role]} />
          )
        }
      />

      <Card className="flex flex-col">
        {members && members.length > 0 ? (
          <MembersList org={org} members={members} currentUserId={user?.id} canManage={canManage} />
        ) : (
          <p className="p-md text-body-sm text-on-surface-variant">Loading members…</p>
        )}
        {canManage && <PendingInvites orgId={org.id} />}
      </Card>

      <div className="flex flex-col gap-xs text-body-sm text-on-surface-variant">
        <span>
          <strong className="text-on-surface">Owner</strong>: everything, including members and the organization itself.
        </span>
        <span>
          <strong className="text-on-surface">Admin</strong>: add devices, send commands, view screens and files, manage alerts and integrations.
        </span>
        <span>
          <strong className="text-on-surface">Viewer</strong>: see devices, activity and alerts. Nothing private, nothing that changes a laptop.
        </span>
      </div>

      {canManage && <InviteDialog orgId={org.id} open={inviteOpen} onClose={() => setInviteOpen(false)} />}
    </div>
  );
}
