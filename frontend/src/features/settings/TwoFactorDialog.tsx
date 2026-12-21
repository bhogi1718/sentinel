import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { FormEvent } from "react";
import { authApi } from "@/api/auth.api";
import type { TwoFactorStatus } from "@/api/auth.api";
import { extractErrorMessage } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { Button, Input } from "@/components/ui/kit";

interface TwoFactorDialogProps {
  open: boolean;
  onClose: () => void;
  status: TwoFactorStatus | undefined;
}

type Step =
  | { name: "overview" }
  | { name: "setup"; secret: string; qr: string }
  | { name: "codes"; recoveryCodes: string[] }
  | { name: "disable" };

/// Turn two-factor sign-in on or off: scan a QR code with an authenticator
/// app, confirm one code, and keep the recovery codes shown once. The
/// parent mounts it only while open, so each visit starts fresh.
export function TwoFactorDialog({ open, onClose, status }: TwoFactorDialogProps) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>({ name: "overview" });
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function refreshStatus(): Promise<void> {
    return queryClient.invalidateQueries({ queryKey: queryKeys.twoFactor });
  }

  function beginSetup(): Promise<void> {
    return run(async () => {
      const { secret, otpauthUrl } = await authApi.twoFactorSetup();
      // Loaded only when someone sets two-factor up, so the QR code library
      // stays out of the main bundle.
      const { default: QRCode } = await import("qrcode");
      const qr = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 192 });
      setCode("");
      setStep({ name: "setup", secret, qr });
    });
  }

  function confirmSetup(e: FormEvent): Promise<void> {
    e.preventDefault();
    return run(async () => {
      const recoveryCodes = await authApi.twoFactorEnable(code);
      await refreshStatus();
      setStep({ name: "codes", recoveryCodes });
    });
  }

  function confirmDisable(e: FormEvent): Promise<void> {
    e.preventDefault();
    return run(async () => {
      await authApi.twoFactorDisable(password, code);
      await refreshStatus();
      setPassword("");
      setCode("");
      setStep({ name: "overview" });
    });
  }

  const enabled = status?.enabled ?? false;
  const locked = busy || step.name === "codes";

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Two-factor sign-in"
      icon="shield"
      description={
        step.name === "codes"
          ? "Save these recovery codes now. Each works once if you lose your phone, and they will not be shown again."
          : "Sign in with a code from an authenticator app as well as your password."
      }
      className="max-w-md"
    >
      <div className="flex flex-col gap-md">
        {step.name === "overview" && (
          <>
            <p className="text-body-sm text-on-surface-variant">
              {enabled
                ? `Two-factor sign-in is on. ${status?.recoveryCodesLeft ?? 0} recovery codes left.`
                : "Two-factor sign-in is off. Anyone with your password can sign in."}
            </p>
            {error && <ErrorBox message={error} />}
            {enabled ? (
              <Button variant="danger" icon="lock_open" onClick={() => { setError(null); setCode(""); setStep({ name: "disable" }); }}>
                Turn off
              </Button>
            ) : (
              <Button variant="primary" icon="shield" onClick={() => void beginSetup()} disabled={busy}>
                {busy ? "Starting…" : "Set up"}
              </Button>
            )}
          </>
        )}

        {step.name === "setup" && (
          <form onSubmit={(e) => void confirmSetup(e)} className="flex flex-col gap-md">
            <div className="flex flex-col items-center gap-sm">
              <img src={step.qr} alt="QR code for your authenticator app" width={192} height={192} className="rounded-lg bg-white" />
              <p className="text-center text-body-sm text-on-surface-variant">
                Scan this with an authenticator app (Google Authenticator, Authy, 1Password…), or enter the key by hand:
              </p>
              <code className="break-all rounded bg-surface-container-highest px-2 py-1 text-center font-mono text-body-sm text-on-surface">
                {step.secret}
              </code>
            </div>
            <div className="flex flex-col gap-xs">
              <label htmlFor="setupCode" className="ml-0.5 font-mono text-label-mono uppercase text-on-surface-variant">
                Code from the app
              </label>
              <Input
                id="setupCode"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </div>
            {error && <ErrorBox message={error} />}
            <Button type="submit" variant="primary" disabled={busy || code.length !== 6}>
              {busy ? "Checking…" : "Turn on"}
            </Button>
          </form>
        )}

        {step.name === "codes" && (
          <>
            <ul className="grid grid-cols-2 gap-xs rounded-lg bg-surface-container-highest p-sm font-mono text-body-sm text-on-surface">
              {step.recoveryCodes.map((recoveryCode) => (
                <li key={recoveryCode}>{recoveryCode}</li>
              ))}
            </ul>
            <div className="flex gap-sm">
              <Button icon="content_copy" onClick={() => void navigator.clipboard.writeText(step.recoveryCodes.join("\n"))}>
                Copy
              </Button>
              <Button variant="primary" icon="check" className="ml-auto" onClick={onClose}>
                I saved them
              </Button>
            </div>
          </>
        )}

        {step.name === "disable" && (
          <form onSubmit={(e) => void confirmDisable(e)} className="flex flex-col gap-md">
            <div className="flex flex-col gap-xs">
              <label htmlFor="disablePassword" className="ml-0.5 font-mono text-label-mono uppercase text-on-surface-variant">
                Password
              </label>
              <Input
                id="disablePassword"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-xs">
              <label htmlFor="disableCode" className="ml-0.5 font-mono text-label-mono uppercase text-on-surface-variant">
                Authenticator or recovery code
              </label>
              <Input id="disableCode" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            {error && <ErrorBox message={error} />}
            <div className="flex gap-sm">
              <Button type="button" onClick={() => { setError(null); setStep({ name: "overview" }); }} disabled={busy}>
                Back
              </Button>
              <Button type="submit" variant="danger" className="ml-auto" disabled={locked || !password || code.trim().length < 6}>
                {busy ? <Icon name="sync" size={16} className="animate-spin" /> : "Turn off"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}

function ErrorBox({ message }: { message: string }) {
  return <div className="rounded-lg border border-error/30 bg-error/10 px-3 py-2 text-body-sm text-error">{message}</div>;
}
