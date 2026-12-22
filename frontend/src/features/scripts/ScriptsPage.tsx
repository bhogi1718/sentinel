import { useState } from "react";
import type { FormEvent } from "react";
import { extractErrorMessage } from "@/api/client";
import type { Script, ScriptRun, ScriptRunStatus } from "@/api/scripts.api";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InlineErrorBanner } from "@/components/ui/InlineErrorBanner";
import { Button, Card, Input, PageHeader, SectionLabel, StateBlock, StatusPill } from "@/components/ui/kit";
import { useDevices } from "@/features/devices/useDevices";
import { useCurrentOrg } from "@/features/org/useOrg";
import { formatRelativeTime } from "@/lib/time";
import { usePageMeta } from "@/lib/usePageMeta";
import { useScriptActions, useScriptRuns, useScripts } from "./useScripts";

const FIELD_CLASS =
  "rounded-lg border border-outline-variant bg-surface-container px-3 py-2.5 text-body-sm text-on-surface outline-none focus:border-primary/60 focus:ring-1 focus:ring-primary/30";

const RUN_PILL: Record<ScriptRunStatus, { tone: "default" | "success" | "warning" | "danger"; label: string }> = {
  RUNNING: { tone: "warning", label: "Running" },
  SUCCESS: { tone: "success", label: "Succeeded" },
  FAILED: { tone: "danger", label: "Failed" },
  TIMEOUT: { tone: "danger", label: "Timed out" },
  REFUSED: { tone: "danger", label: "Refused" },
};

function ScriptForm({ orgId, script, onDone }: { orgId: string; script?: Script; onDone: () => void }) {
  const { save } = useScriptActions(orgId);
  const [name, setName] = useState(script?.name ?? "");
  const [description, setDescription] = useState(script?.description ?? "");
  const [body, setBody] = useState(script?.body ?? "");

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate({ scriptId: script?.id, input: { name, description, body } }, { onSuccess: onDone });
  }

  return (
    <Card className="p-md">
      <form onSubmit={submit} className="flex flex-col gap-md">
        <label className="flex flex-col gap-1">
          <span className="font-mono text-label-mono uppercase tracking-wider text-on-surface-variant">Name</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-label-mono uppercase tracking-wider text-on-surface-variant">What it does</span>
          <Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-mono text-label-mono uppercase tracking-wider text-on-surface-variant">PowerShell</span>
          <textarea
            className={`${FIELD_CLASS} min-h-40 font-mono`}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            spellCheck={false}
            required
          />
        </label>
        <p className="text-body-sm text-on-surface-variant">
          Runs as SYSTEM on laptops that turned scripts on. Everything you save, run or delete here is recorded in the audit log.
        </p>
        {save.isError && <InlineErrorBanner message={extractErrorMessage(save.error)} onRetry={() => save.reset()} />}
        <div className="flex gap-sm">
          <Button type="submit" variant="primary" icon="check" disabled={save.isPending || !name.trim() || !body.trim()}>
            {script ? "Save changes" : "Save script"}
          </Button>
          <Button type="button" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function RunOutput({ run }: { run: ScriptRun }) {
  const pill = RUN_PILL[run.status];
  return (
    <Card className="flex flex-col gap-sm p-md">
      <div className="flex flex-wrap items-center gap-md">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-body-md text-on-surface">
            {run.scriptName} on {run.deviceName}
          </span>
          <span className="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">
            {run.startedByEmail} · {formatRelativeTime(run.startedAt)}
            {run.durationMs !== null && ` · ${(run.durationMs / 1000).toFixed(1)}s`}
            {run.exitCode !== null && ` · exit ${run.exitCode}`}
          </span>
        </div>
        <StatusPill tone={pill.tone} label={pill.label} pulse={run.status === "RUNNING"} />
      </div>
      {run.output && (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-container p-sm font-mono text-[12px] text-on-surface">{run.output}</pre>
      )}
    </Card>
  );
}

export function ScriptsPage() {
  usePageMeta("Scripts", "Saved PowerShell scripts you can run on your laptops.");
  const { org, can } = useCurrentOrg();
  const canManage = can("scripts:manage");
  const scripts = useScripts(org.id);
  const runs = useScriptRuns(org.id);
  const devices = useDevices(org.id);
  const { remove, run } = useScriptActions(org.id);

  const [editing, setEditing] = useState<Script | "new" | null>(null);
  const [running, setRunning] = useState<Script | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [deleting, setDeleting] = useState<Script | null>(null);

  const online = (devices.data ?? []).filter((d) => d.isOnline);

  return (
    <div className="flex flex-col gap-lg">
      <PageHeader
        title="Scripts"
        subtitle={`PowerShell saved for ${org.name}. Only Owners can run them, and only on laptops where scripts were switched on at install time.`}
        icon="terminal"
      />

      <section className="flex flex-col gap-sm">
        <SectionLabel
          trailing={
            canManage && !editing ? (
              <Button icon="add" onClick={() => setEditing("new")}>
                New script
              </Button>
            ) : undefined
          }
        >
          Saved scripts
        </SectionLabel>
        {editing && <ScriptForm orgId={org.id} script={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}
        {scripts.isError ? (
          <InlineErrorBanner message={extractErrorMessage(scripts.error)} onRetry={() => void scripts.refetch()} />
        ) : scripts.data && scripts.data.length > 0 ? (
          scripts.data.map((script) => (
            <Card key={script.id} className="flex flex-wrap items-center gap-md p-md">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-body-md text-on-surface">{script.name}</span>
                {script.description && <span className="text-body-sm text-on-surface-variant">{script.description}</span>}
              </div>
              {canManage && (
                <div className="flex gap-sm">
                  <Button
                    icon="play_arrow"
                    onClick={() => {
                      setRunning(script);
                      setDeviceId(online[0]?.id ?? "");
                    }}
                  >
                    Run
                  </Button>
                  <Button icon="edit" onClick={() => setEditing(script)}>
                    Edit
                  </Button>
                  <Button icon="delete" variant="danger" onClick={() => setDeleting(script)}>
                    Delete
                  </Button>
                </div>
              )}
            </Card>
          ))
        ) : (
          !scripts.isLoading &&
          !editing && (
            <StateBlock icon="terminal" title="No scripts yet">
              {canManage ? "Save one to run it on a laptop. You need two-factor sign-in turned on first." : "An Owner can save scripts here."}
            </StateBlock>
          )
        )}
      </section>

      {running && (
        <Card className="flex flex-col gap-md p-md">
          <span className="text-body-md text-on-surface">Run “{running.name}” on</span>
          <select className={FIELD_CLASS} value={deviceId} onChange={(e) => setDeviceId(e.target.value)} aria-label="Laptop">
            {online.length === 0 && <option value="">No laptop is online</option>}
            {online.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {run.isError && <InlineErrorBanner message={extractErrorMessage(run.error)} onRetry={() => run.reset()} />}
          <div className="flex gap-sm">
            <Button
              variant="primary"
              icon="play_arrow"
              disabled={!deviceId || run.isPending}
              onClick={() => run.mutate({ scriptId: running.id, deviceId }, { onSuccess: () => setRunning(null) })}
            >
              Run now
            </Button>
            <Button onClick={() => setRunning(null)}>Cancel</Button>
          </div>
        </Card>
      )}

      <section className="flex flex-col gap-sm">
        <SectionLabel>Recent runs</SectionLabel>
        {runs.isError ? (
          <InlineErrorBanner message={extractErrorMessage(runs.error)} onRetry={() => void runs.refetch()} />
        ) : runs.data && runs.data.length > 0 ? (
          runs.data.map((r) => <RunOutput key={r.id} run={r} />)
        ) : (
          !runs.isLoading && <p className="px-xs text-body-sm text-on-surface-variant">Nothing has been run yet.</p>
        )}
      </section>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this script?"
        description={`“${deleting?.name ?? ""}” will be removed. Past runs keep a copy of what they ran.`}
        confirmLabel="Delete script"
        icon="delete"
        danger
        isConfirming={remove.isPending}
        errorMessage={remove.isError ? extractErrorMessage(remove.error) : null}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onCancel={() => {
          remove.reset();
          setDeleting(null);
        }}
      />
    </div>
  );
}
