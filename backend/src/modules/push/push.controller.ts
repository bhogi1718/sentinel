import { Request, Response } from "express";
import { sendSuccess } from "../../common/ApiResponse";
import { getUser } from "../../common/requestContext";
import { pushService } from "./push.service";
import { SubscribeInput } from "./push.validation";

export const pushController = {
  /// Whether push is available here, the key a browser needs to subscribe,
  /// and how many of this person's devices are subscribed.
  async status(req: Request, res: Response): Promise<void> {
    sendSuccess(res, { publicKey: pushService.publicKey(), devices: await pushService.count(getUser(req).id) });
  },

  async subscribe(req: Request, res: Response): Promise<void> {
    await pushService.subscribe(getUser(req).id, req.body as SubscribeInput);
    sendSuccess(res, { subscribed: true }, 201);
  },

  async unsubscribe(req: Request, res: Response): Promise<void> {
    await pushService.unsubscribe(getUser(req).id, (req.body as { endpoint: string }).endpoint);
    sendSuccess(res, { subscribed: false });
  },
};
