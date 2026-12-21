import { ApiError } from "../../common/ApiError";
import { deviceRepository } from "../device/device.repository";
import { alertRepository } from "./alert.repository";
import { KIND_INFO, MAX_RULES_PER_ORG } from "./alert.types";
import { CreateRuleInput, ListAlertsQuery, UpdateRuleInput } from "./alert.validation";

export const alertService = {
  listRules: (orgId: string) => alertRepository.listRules(orgId),

  async createRule(orgId: string, input: CreateRuleInput) {
    if (input.deviceId && !(await deviceRepository.findInOrg(orgId, input.deviceId))) {
      throw ApiError.notFound("Device not found");
    }
    if ((await alertRepository.countRules(orgId)) >= MAX_RULES_PER_ORG) {
      throw ApiError.conflict(`An organization can have up to ${MAX_RULES_PER_ORG} alert rules`);
    }
    // Offline rules count minutes offline in the threshold itself.
    const forMinutes = KIND_INFO[input.kind].unit === "minutes" ? 0 : input.forMinutes;
    return alertRepository.createRule(orgId, { ...input, forMinutes });
  },

  async updateRule(orgId: string, ruleId: string, input: UpdateRuleInput) {
    const rule = await alertRepository.updateRule(orgId, ruleId, input);
    if (!rule) throw ApiError.notFound("Alert rule not found");
    return rule;
  },

  async deleteRule(orgId: string, ruleId: string): Promise<void> {
    if (!(await alertRepository.deleteRule(orgId, ruleId))) throw ApiError.notFound("Alert rule not found");
  },

  list: (orgId: string, query: ListAlertsQuery) => alertRepository.list(orgId, query.state, query.limit),

  async acknowledge(orgId: string, alertId: string, userId: string) {
    const alert = await alertRepository.findInOrg(orgId, alertId);
    if (!alert) throw ApiError.notFound("Alert not found");
    if (alert.state === "RESOLVED") throw ApiError.conflict("This alert is already resolved");
    // Already acknowledged is not an error: the end state is what was asked for.
    if (alert.state === "FIRING") await alertRepository.acknowledge(orgId, alertId, userId, new Date());
    return alertRepository.findInOrg(orgId, alertId);
  },
};
