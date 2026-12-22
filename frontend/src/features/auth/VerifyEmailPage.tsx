import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { authApi } from "@/api/auth.api";
import { extractErrorMessage } from "@/api/client";
import { Icon } from "@/components/ui/Icon";
import { Button } from "@/components/ui/kit";
import { routes } from "@/lib/routes";
import { usePageMeta } from "@/lib/usePageMeta";
import { AuthShell } from "./AuthShell";

export function VerifyEmailPage() {
  usePageMeta("Confirm your email", "Confirm your Sentinel email address.");
  const token = useSearchParams()[0].get("token") ?? "";
  const [state, setState] = useState<"working" | "done" | "failed">(token === "" ? "failed" : "working");
  const [message, setMessage] = useState<string | null>(token === "" ? "This page needs the link from your email." : null);
  // A link works once; React's dev double-run must not spend it twice.
  const started = useRef(false);

  useEffect(() => {
    if (token === "" || started.current) return;
    started.current = true;
    authApi
      .confirmEmailVerification(token)
      .then(() => setState("done"))
      .catch((err: unknown) => {
        setMessage(extractErrorMessage(err));
        setState("failed");
      });
  }, [token]);

  return (
    <AuthShell title="Confirm your email">
      <div className="flex flex-col items-center gap-sm text-center">
        {state === "working" && <Icon name="sync" size={28} className="animate-spin text-primary" />}
        {state === "done" && (
          <>
            <Icon name="check_circle" size={28} className="text-success" />
            <p className="text-body-md text-on-surface">Email confirmed</p>
          </>
        )}
        {state === "failed" && <p className="text-body-sm text-error">{message}</p>}
        <Link to={routes.login} className="mt-xs">
          <Button variant={state === "done" ? "primary" : "secondary"}>Go to the console</Button>
        </Link>
      </div>
    </AuthShell>
  );
}
