import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { scriptsApi } from "@/api/scripts.api";
import type { ScriptInput } from "@/api/scripts.api";
import { queryKeys } from "@/api/queryKeys";

export function useScripts(orgId: string) {
  return useQuery({ queryKey: queryKeys.scripts(orgId), queryFn: () => scriptsApi.list(orgId) });
}

/// Polls while any run is still going, so its output appears on its own.
export function useScriptRuns(orgId: string) {
  return useQuery({
    queryKey: queryKeys.scriptRuns(orgId),
    queryFn: () => scriptsApi.listRuns(orgId),
    refetchInterval: (query) => (query.state.data?.some((run) => run.status === "RUNNING") ? 2_000 : 30_000),
  });
}

export function useScriptActions(orgId: string) {
  const queryClient = useQueryClient();
  const refreshScripts = () => queryClient.invalidateQueries({ queryKey: queryKeys.scripts(orgId) });
  const refreshRuns = () => queryClient.invalidateQueries({ queryKey: queryKeys.scriptRuns(orgId) });

  return {
    save: useMutation({
      mutationFn: (args: { scriptId?: string; input: ScriptInput }) =>
        args.scriptId ? scriptsApi.update(orgId, args.scriptId, args.input) : scriptsApi.create(orgId, args.input),
      onSuccess: refreshScripts,
    }),
    remove: useMutation({ mutationFn: (scriptId: string) => scriptsApi.remove(orgId, scriptId), onSuccess: refreshScripts }),
    run: useMutation({
      mutationFn: (args: { scriptId: string; deviceId: string }) => scriptsApi.run(orgId, args.scriptId, args.deviceId),
      onSuccess: refreshRuns,
    }),
  };
}
