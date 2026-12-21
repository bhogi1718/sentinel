import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "@/components/ui/Icon";
import { Card } from "@/components/ui/kit";
import { routes } from "@/lib/routes";

/// The centered card the account pages share: brand, a title, the form.
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-margin-mobile">
      <div className="w-full max-w-sm">
        <Link to={routes.home} aria-label="Back to the Sentinel home page" className="mb-lg flex flex-col items-center gap-sm text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10 text-primary">
            <Icon name="security" size={28} />
          </div>
          <h1 className="text-display font-semibold tracking-tight text-on-surface">{title}</h1>
        </Link>
        <Card className="p-md">{children}</Card>
        <p className="mt-md text-center text-body-sm text-on-surface-variant">
          <Link to={routes.login} className="text-primary underline-offset-4 hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
