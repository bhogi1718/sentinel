import { useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { authApi } from "@/api/auth.api";
import { extractErrorMessage } from "@/api/client";
import { Icon } from "@/components/ui/Icon";
import { Button } from "@/components/ui/kit";
import { NEW_PASSWORD_MIN_LENGTH } from "@/lib/passwordRules";
import { routes } from "@/lib/routes";
import { usePageMeta } from "@/lib/usePageMeta";
import { AuthShell } from "./AuthShell";
import { PasswordInput } from "./PasswordInput";

export function ResetPasswordPage() {
  usePageMeta("Choose a new password", "Set a new Sentinel password.");
  const token = useSearchParams()[0].get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tooShort = password.length > 0 && password.length < NEW_PASSWORD_MIN_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== password;
  const ready = token !== "" && password.length >= NEW_PASSWORD_MIN_LENGTH && password === confirm;

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await authApi.confirmPasswordReset(token, password);
      setDone(true);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (token === "") {
    return (
      <AuthShell title="Choose a new password">
        <p className="text-body-sm text-on-surface-variant">
          This page needs the link from your email.{" "}
          <Link to={routes.forgotPassword} className="text-primary underline-offset-4 hover:underline">
            Ask for a new one
          </Link>
          .
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password">
      {done ? (
        <div className="flex flex-col items-center gap-sm text-center">
          <Icon name="check_circle" size={28} className="text-success" />
          <p className="text-body-md text-on-surface">Password changed</p>
          <p className="text-body-sm text-on-surface-variant">You've been signed out everywhere. Sign in with your new password.</p>
          <Link to={routes.login} className="mt-xs">
            <Button variant="primary">Sign in</Button>
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <label htmlFor="newPassword" className="ml-0.5 font-mono text-label-mono uppercase text-on-surface-variant">
              New password
            </label>
            <PasswordInput id="newPassword" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {tooShort && <p className="text-body-sm text-error">At least {NEW_PASSWORD_MIN_LENGTH} characters.</p>}
          </div>
          <div className="flex flex-col gap-xs">
            <label htmlFor="confirmPassword" className="ml-0.5 font-mono text-label-mono uppercase text-on-surface-variant">
              Confirm
            </label>
            <PasswordInput id="confirmPassword" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            {mismatch && <p className="text-body-sm text-error">The passwords don't match.</p>}
          </div>
          {error && (
            <div className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-body-sm text-error">
              {error}{" "}
              <Link to={routes.forgotPassword} className="underline">
                Ask for a new link
              </Link>
            </div>
          )}
          <Button type="submit" variant="primary" disabled={busy || !ready} className="w-full py-3">
            {busy ? <Icon name="sync" size={18} className="animate-spin" /> : "Change password"}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
