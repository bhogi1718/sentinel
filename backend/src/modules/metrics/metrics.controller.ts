import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getDevice } from "../../common/requestContext";
import { metricsService } from "./metrics.service";
import { MetricsHistoryQuery } from "./metrics.validation";

export const metricsController = {
  async get(req: Request, res: Response): Promise<void> {
    const metrics = await metricsService.getMetrics(getDevice(req));
    sendSuccess(res, metrics);
  },

  async history(req: Request, res: Response): Promise<void> {
    const { range } = req.query as unknown as MetricsHistoryQuery;
    sendSuccess(res, await metricsService.history(getDevice(req), range));
  },
};
