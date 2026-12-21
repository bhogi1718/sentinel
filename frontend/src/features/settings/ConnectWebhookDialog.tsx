import { useState } from "react";
import type { FormEvent } from "react";
import { extractErrorMessage } from "@/api/client";
import { settingsApi } from "@/api/settings.api";
import { Dialog } from "@/components/ui/Dialog";
import { Button, Input } from "@/components/ui/kit";

interface ConnectWebhookDialogProps {
  orgId: string;
  onClose: () => void;
  onConnected: () => void;
}

/// Paste a Discord, Slack or other webhook address. The server sends a test
/// message before saving it. The parent mounts this only while open.
export function ConnectWebhookDialog({ orgId, onClose, onConnected }: ConnectWebhookDialogProps) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await settingsApi.connectWebhook(orgId, url.trim());
      onConnected();
    } catch (err) {
      setError(extractErrorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!busy}
      title="Connect a webhook"
      icon="send"
      description="Sentinel posts the same messages it sends to Telegram. In Discord: channel settings, Integrations, Webhooks, copy the address. Slack and most chat tools work too."
      className="max-w-md"
    >
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-sm">
        <label htmlFor="webhookUrl" className="ml-1 font-mono text-label-mono uppercase text-on-surface-variant">
          Webhook address
        </label>
        <Input
          id="webhookUrl"
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://discord.com/api/webhooks/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <p className="text-body-sm text-on-surface-variant">
          Only https addresses on public servers work. The address is stored encrypted and is never shown again.
        </p>
        {error && <div className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-body-sm text-error">{error}</div>}
        <div className="mt-sm flex justify-end gap-sm">
          <Button type="button" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || url.trim().length === 0}>
            {busy ? "Sending a test…" : "Connect"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
