import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { param } from "../../common/params";
import { getOrg, getUser } from "../../common/requestContext";
import { scheduleService } from "./schedule.service";
import { SaveScheduleInput, UpdateScheduleInput } from "./schedule.validation";

export const scheduleController = {
  async list(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scheduleService.list(getOrg(req).id));
  },
  async create(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scheduleService.create(getOrg(req).id, getUser(req), req.body as SaveScheduleInput), 201);
  },
  async update(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await scheduleService.update(getOrg(req).id, getUser(req), param(req, "scheduleId"), req.body as UpdateScheduleInput));
  },
  async remove(req: Request, res: Response): Promise<void> {
    await scheduleService.remove(getOrg(req).id, getUser(req), param(req, "scheduleId"));
    sendSuccess(res, { deleted: true });
  },
};
