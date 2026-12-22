import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getDevice } from "../../common/requestContext";
import { eventLogService } from "./eventlog.service";
import { EventLogParams } from "./eventlog.validation";

export const eventLogController = {
  /// Read-only, so not audited (like listing processes).
  async list(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await eventLogService.read(getDevice(req), req.query as unknown as EventLogParams));
  },
};
