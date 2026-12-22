import { param } from "../../common/params";
import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getOrg, getUser } from "../../common/requestContext";
import { alertService } from "./alert.service";
import { CreateRuleInput, ListAlertsQuery, UpdateRuleInput } from "./alert.validation";

export const alertController = {
  async listRules(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await alertService.listRules(getOrg(req).id));
  },

  async createRule(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await alertService.createRule(getOrg(req).id, req.body as CreateRuleInput), 201);
  },

  async updateRule(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await alertService.updateRule(getOrg(req).id, param(req, "ruleId"), req.body as UpdateRuleInput));
  },

  async deleteRule(req: Request, res: Response): Promise<void> {
    await alertService.deleteRule(getOrg(req).id, param(req, "ruleId"));
    sendSuccess(res, { deleted: true });
  },

  async list(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await alertService.list(getOrg(req).id, req.query as unknown as ListAlertsQuery));
  },

  async acknowledge(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await alertService.acknowledge(getOrg(req).id, param(req, "alertId"), getUser(req).id));
  },
};
