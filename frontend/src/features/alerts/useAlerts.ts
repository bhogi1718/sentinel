import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { alertsApi } from "@/api/alerts.api";
import type { AlertFilter, NewAlertRule } from "@/api/alerts.api";
import { queryKeys } from "@/api/queryKeys";

export function useAlerts(orgId: string, state: AlertFilter) {
  return useQuery({
    queryKey: queryKeys.alerts(orgId, state),
    queryFn: () => alertsApi.list(orgId, state),
    // The server judges rules once a minute.
    refetchInterval: 30_000,
  });
}

export function useAlertRules(orgId: string) {
  return useQuery({ queryKey: queryKeys.alertRules(orgId), queryFn: () => alertsApi.listRules(orgId) });
}

/// Every mutation here changes what both lists show.
export function useAlertActions(orgId: string) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.alertsAll(orgId) });

  return {
    acknowledge: useMutation({ mutationFn: (alertId: string) => alertsApi.acknowledge(orgId, alertId), onSuccess: refresh }),
    createRule: useMutation({ mutationFn: (rule: NewAlertRule) => alertsApi.createRule(orgId, rule), onSuccess: refresh }),
    setEnabled: useMutation({
      mutationFn: (args: { ruleId: string; enabled: boolean }) => alertsApi.setRuleEnabled(orgId, args.ruleId, args.enabled),
      onSuccess: refresh,
    }),
    deleteRule: useMutation({ mutationFn: (ruleId: string) => alertsApi.deleteRule(orgId, ruleId), onSuccess: refresh }),
  };
}
