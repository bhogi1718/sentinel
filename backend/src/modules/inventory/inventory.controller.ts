import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getDevice, getOrg } from "../../common/requestContext";
import { inventoryService } from "./inventory.service";
import { SearchProgramsQuery } from "./inventory.validation";

export const inventoryController = {
  async forDevice(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await inventoryService.forDevice(getDevice(req)));
  },

  async searchPrograms(req: Request, res: Response): Promise<void> {
    const { q } = req.query as unknown as SearchProgramsQuery;
    sendSuccess(res, await inventoryService.search(getOrg(req).id, q));
  },
};
