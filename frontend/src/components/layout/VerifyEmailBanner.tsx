import { useMutation, useQuery } from "@tanstack/react-query";
import { authApi } from "@/api/auth.api";
import { extractErrorMessage } from "@/api/client";
import { Icon } from "@/components/ui/Icon";

/// Shown while the signed-in address is unconfirmed. It never blocks
/// anything: confirming only matters for email from Sentinel.
export function VerifyEmailBanner() {
  const { data } = useQuery({ queryKey: ["me", "email-status"], queryFn: () => authApi.me(), staleTime: 5 * 60_000 });
  const resend = useMutation({ mutationFn: () => authApi.requestEmailVerification() });

  if (!data || data.emailVerified !== false) return null;

  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-sm gap-y-1 border-b border-warning/30 bg-warning/10 px-md py-1.5 text-center text-body-sm text-on-surface">
      <Icon name="alternate_email" size={16} className="text-warning" />
      {resend.isSuccess ? (
        <span>Link sent to {data.email}. Check your inbox.</span>
      ) : (
        <>
          <span>Confirm your email address ({data.email}).</span>
          <button
            type="button"
            onClick={() => resend.mutate()}
            disabled={resend.isPending}
            className="font-medium text-primary underline-offset-4 hover:underline disabled:opacity-60"
          >
            {resend.isPending ? "Sending…" : "Send me the link"}
          </button>
          {resend.isError && <span className="text-error">{extractErrorMessage(resend.error)}</span>}
        </>
      )}
    </div>
  );
}
