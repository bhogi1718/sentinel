import { useState } from "react";
import type { FormEvent } from "react";
import { authApi } from "@/api/auth.api";
import { extractErrorMessage } from "@/api/client";
import { Icon } from "@/components/ui/Icon";
import { Button, Input } from "@/components/ui/kit";
import { usePageMeta } from "@/lib/usePageMeta";
import { AuthShell } from "./AuthShell";

export function ForgotPasswordPage() {
  usePageMeta("Forgot password", "Get a link to choose a new Sentinel password.");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await authApi.requestPasswordReset(email.trim());
      setSent(true);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Forgot password">
      {sent ? (
        <div className="flex flex-col items-center gap-sm text-center">
          <Icon name="check_circle" size={28} className="text-success" />
          <p className="text-body-md text-on-surface">Check your email</p>
          <p className="text-body-sm text-on-surface-variant">
            If an account uses that address, a link to choose a new password is on its way. It works once, for an hour.
          </p>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-md">
          <p className="text-body-sm text-on-surface-variant">Enter your account's email and we'll send you a link to choose a new password.</p>
          <div className="flex flex-col gap-xs">
            <label htmlFor="email" className="ml-0.5 font-mono text-label-mono uppercase text-on-surface-variant">
              Email
            </label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              icon="alternate_email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          {error && <div className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-body-sm text-error">{error}</div>}
          <Button type="submit" variant="primary" disabled={busy || email.trim().length === 0} className="w-full py-3">
            {busy ? <Icon name="sync" size={18} className="animate-spin" /> : "Send reset link"}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
