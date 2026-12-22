import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { param } from "../../common/params";
import { getOrg, getUser } from "../../common/requestContext";
import { scriptService } from "./script.service";
import { RunScriptInput, SaveScriptInput } from "./script.validation";

export const scriptController = {
  async list(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scriptService.list(getOrg(req).id));
  },
  async create(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scriptService.save(getOrg(req).id, getUser(req), req.body as SaveScriptInput), 201);
  },
  async update(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scriptService.save(getOrg(req).id, getUser(req), req.body as SaveScriptInput, param(req, "scriptId")));
  },
  async remove(req: Request, res: Response): Promise<void> {
    await scriptService.remove(getOrg(req).id, getUser(req), param(req, "scriptId"));
    sendSuccess(res, { deleted: true });
  },
  async run(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scriptService.start(getOrg(req).id, getUser(req), param(req, "scriptId"), req.body as RunScriptInput), 202);
  },
  async listRuns(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scriptService.listRuns(getOrg(req).id));
  },
  async getRun(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scriptService.getRun(getOrg(req).id, param(req, "runId")));
  },
};
