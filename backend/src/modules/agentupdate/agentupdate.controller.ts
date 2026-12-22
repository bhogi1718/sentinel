import { Request, Response } from "express";
import { Readable } from "stream";
import { sendSuccess } from "../../common/ApiResponse";
import { param } from "../../common/params";
import { getAuditSubject, getDevice } from "../../common/requestContext";
import { auditService } from "../audit/audit.service";
import { agentUpdateService } from "./agentupdate.service";
import { updateTickets } from "./downloadTickets";
import { githubHeaders } from "./releaseSource";

export const agentUpdateController = {
  async status(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await agentUpdateService.status(getDevice(req)));
  },

  /// Replaces the software on the laptop, so it is audited with the version
  /// it moved from and to, whether or not it worked.
  async update(req: Request, res: Response): Promise<void> {
    const device = getDevice(req);
    const origin = `${req.protocol}://${req.get("host") ?? ""}`;
    const version = await auditService.track(
      getAuditSubject(req),
      "AGENT_UPDATED",
      () => agentUpdateService.update(device, origin),
      { from: device.agentVersion },
    );
    sendSuccess(res, { version });
  },

  /// Public, one-time: what the agent fetches. The ticket is the credential.
  async download(req: Request, res: Response): Promise<void> {
    const file = updateTickets.consume(param(req, "ticket"));
    if (!file) {
      res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "This download link is invalid or has expired" } });
      return;
    }
    const upstream = await fetch(file.assetUrl, { headers: githubHeaders("application/octet-stream") });
    if (!upstream.ok || !upstream.body) {
      res.status(502).json({ success: false, error: { code: "DOWNLOAD_FAILED", message: "The release file could not be fetched" } });
      return;
    }
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${file.name}"`);
    const length = upstream.headers.get("content-length");
    if (length) res.setHeader("Content-Length", length);
    Readable.fromWeb(upstream.body).pipe(res);
  },
};
