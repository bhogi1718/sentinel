import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getDevice } from "../../common/requestContext";
import { locationService } from "./location.service";

export const locationController = {
  async get(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await locationService.forDevice(getDevice(req).id));
  },
};
