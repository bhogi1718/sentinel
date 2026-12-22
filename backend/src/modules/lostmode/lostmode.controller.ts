import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getAuditSubject, getDevice } from "../../common/requestContext";
import { auditService } from "../audit/audit.service";
import { lostModeService } from "./lostmode.service";
import { LostModeInput } from "./lostmode.validation";

export const lostModeController = {
  async activate(req: Request, res: Response): Promise<void> {
    const input = req.body as LostModeInput;
    const result = await auditService.track(
      getAuditSubject(req),
      "LOST_MODE_SET",
      () => lostModeService.activate(getDevice(req), input),
      { contact: input.contact, trackLocation: input.trackLocation },
    );
    sendSuccess(res, result);
  },

  async clear(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await auditService.track(getAuditSubject(req), "LOST_MODE_CLEARED", () => lostModeService.clear(getDevice(req))));
  },
};
