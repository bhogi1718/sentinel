import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getAuditSubject, getDevice } from "../../common/requestContext";
import { auditService } from "../audit/audit.service";
import { winServiceService } from "./winservice.service";
import { ServiceControlParams } from "./winservice.validation";

export const winServiceController = {
  async list(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await winServiceService.list(getDevice(req)));
  },

  /// Changing a service changes the machine, so it is audited, with the
  /// service and the action, whether or not it worked.
  async control(req: Request, res: Response): Promise<void> {
    const params = req.params as unknown as ServiceControlParams;
    const result = await auditService.track(
      getAuditSubject(req),
      "SERVICE_CONTROLLED",
      () => winServiceService.control(getDevice(req), params),
      { service: params.name, action: params.action },
    );
    sendSuccess(res, result);
  },
};
