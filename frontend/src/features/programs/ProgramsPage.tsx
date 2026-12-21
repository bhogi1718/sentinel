import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { extractErrorMessage } from "@/api/client";
import { inventoryApi } from "@/api/inventory.api";
import { queryKeys } from "@/api/queryKeys";
import { InlineErrorBanner } from "@/components/ui/InlineErrorBanner";
import { Card, Input, PageHeader, StateBlock } from "@/components/ui/kit";
import { useCurrentOrg } from "@/features/org/useOrg";
import { routes } from "@/lib/routes";
import { usePageMeta } from "@/lib/usePageMeta";

/// Which laptops have a program installed, across the organization.
export function ProgramsPage() {
  usePageMeta("Programs", "Find which laptops have a program installed.");
  const { org } = useCurrentOrg();
  const [text, setText] = useState("");
  const q = text.trim();

  const { data, isError, error, isFetching, refetch } = useQuery({
    queryKey: queryKeys.programSearch(org.id, q),
    queryFn: () => inventoryApi.searchPrograms(org.id, q),
    enabled: q.length >= 2,
  });

  return (
    <div className="flex flex-col gap-lg">
      <PageHeader title="Programs" subtitle={`Search what is installed across ${org.name}'s laptops, from the lists their agents report.`} icon="search" />

      <Input icon="search" placeholder="Program name, e.g. chrome" aria-label="Search installed programs" value={text} onChange={(e) => setText(e.target.value)} />

      {q.length < 2 ? (
        <StateBlock icon="search" title="Type at least two letters" />
      ) : isError ? (
        <InlineErrorBanner message={extractErrorMessage(error)} onRetry={() => void refetch()} />
      ) : !data ? (
        <p className="px-xs text-body-sm text-on-surface-variant">{isFetching ? "Searching…" : ""}</p>
      ) : data.length === 0 ? (
        <StateBlock icon="search" title="No laptop has a program like that" />
      ) : (
        data.map((match) => (
          <Card key={`${match.name}-${match.version}`} className="flex flex-col gap-xs p-md">
            <div className="flex flex-wrap items-baseline justify-between gap-sm">
              <span className="text-body-md text-on-surface">{match.name}</span>
              <span className="font-mono text-[11px] text-on-surface-variant">{match.version ?? ""}</span>
            </div>
            {match.publisher && <span className="text-body-sm text-on-surface-variant">{match.publisher}</span>}
            <div className="flex flex-wrap gap-sm pt-xs">
              {match.devices.map((device) => (
                <Link
                  key={device.id}
                  to={routes.device(org.id, device.id)}
                  className="rounded-full border border-outline-variant px-2.5 py-0.5 text-body-sm text-primary hover:border-primary/60"
                >
                  {device.name}
                </Link>
              ))}
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
