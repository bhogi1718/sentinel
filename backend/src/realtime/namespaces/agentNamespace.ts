import { DefaultEventsMap, Server as SocketIOServer, Socket } from "socket.io";
import { logger } from "../../config/logger";
import { commandService } from "../../modules/command/command.service";
import { commandAckSchema } from "../../modules/command/command.validation";
import { deviceRepository } from "../../modules/device/device.repository";
import { deviceService } from "../../modules/device/device.service";
import { AuthenticatedDevice } from "../../modules/device/device.types";
import { eventService } from "../../modules/event/event.service";
import { reportEventSchema } from "../../modules/event/event.validation";
import { eventLogService } from "../../modules/eventlog/eventlog.service";
import { eventLogResponseSchema } from "../../modules/eventlog/eventlog.validation";
import { fileService } from "../../modules/file/file.service";
import { fileListErrorSchema, fileListResponseSchema } from "../../modules/file/file.validation";
import { inventoryService } from "../../modules/inventory/inventory.service";
import { inventoryReportSchema } from "../../modules/inventory/inventory.validation";
import { metricsService } from "../../modules/metrics/metrics.service";
import { metricsResponseSchema } from "../../modules/metrics/metrics.validation";
import { scriptService } from "../../modules/script/script.service";
import { scriptResponseSchema } from "../../modules/script/script.validation";
import { locationReportSchema, locationService } from "../../modules/location/location.service";
import { lostModeService } from "../../modules/lostmode/lostmode.service";
import { agentUpdateService } from "../../modules/agentupdate/agentupdate.service";
import { updateResponseSchema } from "../../modules/agentupdate/agentupdate.validation";
import { winServiceService } from "../../modules/winservice/winservice.service";
import { serviceControlResponseSchema, servicesListResponseSchema } from "../../modules/winservice/winservice.validation";
import { processService } from "../../modules/process/process.service";
import { processListResponseSchema } from "../../modules/process/process.validation";
import { screenshotService } from "../../modules/screenshot/screenshot.service";
import { screenshotErrorSchema } from "../../modules/screenshot/screenshot.validation";
import { streamService } from "../../modules/stream/stream.service";
import { videoAnswerSchema } from "../../modules/stream/stream.validation";
import { presence } from "../presence";
import { deviceRoom } from "../rooms";
import { broadcastDeviceStatus } from "../socket";

export interface AgentSocketData {
  deviceId?: string;
  /// Whether this agent can send live video (see stream.service.ts).
  supportsVideo?: boolean;
}

type AgentSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, AgentSocketData> & {
  device?: AuthenticatedDevice;
};

export function registerAgentNamespace(io: SocketIOServer): void {
  const namespace = io.of("/agent");

  namespace.use((socket: AgentSocket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;

    if (!token) {
      next(new Error("Missing device token"));
      return;
    }

    // socket.io's middleware type expects a void-returning function, so the
    // actual (necessarily async) authentication work runs in this inner
    // IIFE rather than making the outer callback itself async.
    void (async () => {
      try {
        const device = await deviceService.authenticate(token);
        if (!device) {
          next(new Error("Invalid device token"));
          return;
        }

        socket.device = device;
        next();
      } catch (err) {
        logger.error("Agent auth middleware failed", { error: err instanceof Error ? err.message : err });
        next(new Error("Authentication temporarily unavailable"));
      }
    })();
  });

  namespace.on("connection", (socket: AgentSocket) => {
    const device = socket.device!;
    logger.info(`Agent connected: ${device.name} (${device.id})`);
    socket.data.deviceId = device.id;
    const capabilities: unknown = socket.handshake.auth?.capabilities;
    socket.data.supportsVideo = Array.isArray(capabilities) && capabilities.includes("video");
    presence.connected(device.id, socket.id);
    // Requests to this agent are addressed to its device room (see
    // findAgentSocket). Joining the in-memory adapter's room is synchronous,
    // so the socket is reachable before any handler below can run.
    void socket.join(deviceRoom(device.id));

    // Untrusted text from the handshake: keep it only if it looks like a version.
    const reported: unknown = socket.handshake.auth?.version;
    const agentVersion = typeof reported === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(reported) ? reported : null;
    deviceRepository.setOnlineStatus(device.id, true, agentVersion).catch((err: unknown) => {
      logger.error(`Failed to mark device ${device.id} online`, { error: err instanceof Error ? err.message : err });
    });
    broadcastDeviceStatus(device.orgId, device.id, true);
    void lostModeService.onAgentConnected(device.id);

    socket.on("event:report", (payload: unknown, ack: (response: { success: boolean; error?: string }) => void) => {
      const parsed = reportEventSchema.safeParse(payload);

      if (!parsed.success) {
        ack({ success: false, error: "Invalid event payload" });
        return;
      }

      void (async () => {
        try {
          await eventService.recordEvent(device, parsed.data);
          await deviceRepository.updateLastSeen(device.id);
          ack({ success: true });
        } catch (err) {
          logger.error(`Failed to record event from device ${device.id}`, {
            error: err instanceof Error ? err.message : err,
          });
          ack({ success: false, error: "Failed to record event" });
        }
      })();
    });

    socket.on("command:ack", (payload: unknown) => {
      const parsed = commandAckSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed command:ack from device ${device.id}`, { payload });
        return;
      }

      void (async () => {
        try {
          await commandService.resolveAck(device.id, parsed.data.commandId, parsed.data.success, parsed.data.error);
        } catch (err) {
          logger.error(`Failed to resolve command:ack from device ${device.id}`, {
            error: err instanceof Error ? err.message : err,
          });
        }
      })();
    });

    socket.on("location:report", (payload: unknown) => {
      const parsed = locationReportSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed location:report from device ${device.id}`);
        return;
      }
      locationService.record(device.id, parsed.data).catch((err: unknown) => {
        logger.error(`Failed to store a location for device ${device.id}`, { error: err instanceof Error ? err.message : err });
      });
    });

    socket.on("inventory:report", (payload: unknown) => {
      const parsed = inventoryReportSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed inventory:report from device ${device.id}`);
        return;
      }
      inventoryService.record(device, parsed.data).catch((err: unknown) => {
        logger.error(`Failed to store inventory for device ${device.id}`, { error: err instanceof Error ? err.message : err });
      });
    });

    socket.on("metrics:response", (payload: unknown) => {
      const parsed = metricsResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed metrics:response from device ${device.id}`, { payload });
        return;
      }

      metricsService.resolveResponse(device.id, parsed.data.requestId, parsed.data.metrics);
    });

    socket.on("eventlog:response", (payload: unknown) => {
      const parsed = eventLogResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed eventlog:response from device ${device.id}`);
        return;
      }
      eventLogService.resolve(device.id, parsed.data);
    });

    socket.on("script:response", (payload: unknown) => {
      const parsed = scriptResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed script:response from device ${device.id}`);
        return;
      }
      scriptService.resolve(device.id, parsed.data);
    });

    socket.on("update:response", (payload: unknown) => {
      const parsed = updateResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed update:response from device ${device.id}`);
        return;
      }
      agentUpdateService.resolve(device.id, parsed.data);
    });

    socket.on("services:list:response", (payload: unknown) => {
      const parsed = servicesListResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed services:list:response from device ${device.id}`);
        return;
      }
      winServiceService.resolveList(device.id, parsed.data);
    });

    socket.on("services:control:response", (payload: unknown) => {
      const parsed = serviceControlResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed services:control:response from device ${device.id}`);
        return;
      }
      winServiceService.resolveControl(device.id, parsed.data);
    });

    socket.on("process:list:response", (payload: unknown) => {
      const parsed = processListResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed process:list:response from device ${device.id}`, { payload });
        return;
      }

      processService.resolveResponse(device.id, parsed.data.requestId, parsed.data.processes);
    });

    socket.on("files:list:response", (payload: unknown) => {
      const parsed = fileListResponseSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed files:list:response from device ${device.id}`, { payload });
        return;
      }

      fileService.resolveListResponse(device.id, parsed.data.requestId, parsed.data.entries);
    });

    socket.on("files:list:error", (payload: unknown) => {
      const parsed = fileListErrorSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed files:list:error from device ${device.id}`, { payload });
        return;
      }

      fileService.rejectListResponse(device.id, parsed.data.requestId, parsed.data.error);
    });

    // The agent's Socket.IO client library can only send a single Payload
    // per emit - no variant mixes text and binary - so the requestId is
    // prefixed onto the binary chunk itself as a fixed 36-byte UUID string
    // rather than sent as a separate argument (see socket_client.rs).
    const REQUEST_ID_PREFIX_LENGTH = 36;

    socket.on("files:download:chunk", (framed: unknown) => {
      if (!Buffer.isBuffer(framed) || framed.length < REQUEST_ID_PREFIX_LENGTH) {
        logger.error(`Received malformed files:download:chunk from device ${device.id}`);
        return;
      }

      const requestId = framed.toString("utf8", 0, REQUEST_ID_PREFIX_LENGTH);
      const chunk = framed.subarray(REQUEST_ID_PREFIX_LENGTH);
      fileService.handleDownloadChunk(device.id, requestId, chunk);
    });

    socket.on("files:download:complete", (payload: unknown) => {
      const requestId = (payload as { requestId?: unknown } | undefined)?.requestId;
      if (typeof requestId !== "string") {
        logger.error(`Received malformed files:download:complete from device ${device.id}`);
        return;
      }

      fileService.handleDownloadComplete(device.id, requestId);
    });

    socket.on("files:download:error", (payload: unknown) => {
      const data = payload as { requestId?: unknown; error?: unknown } | undefined;
      if (typeof data?.requestId !== "string" || typeof data.error !== "string") {
        logger.error(`Received malformed files:download:error from device ${device.id}`);
        return;
      }

      fileService.handleDownloadError(device.id, data.requestId, data.error);
    });

    // A screenshot fits in a single binary emit (unlike file downloads,
    // which chunk), so the requestId is prefixed the same way a download
    // chunk's is - see socket_client.rs's handle_screenshot_request.
    socket.on("screenshot:response", (framed: unknown) => {
      if (!Buffer.isBuffer(framed) || framed.length < REQUEST_ID_PREFIX_LENGTH) {
        logger.error(`Received malformed screenshot:response from device ${device.id}`);
        return;
      }

      const requestId = framed.toString("utf8", 0, REQUEST_ID_PREFIX_LENGTH);
      const pngBytes = framed.subarray(REQUEST_ID_PREFIX_LENGTH);
      screenshotService.resolveResponse(device.id, requestId, pngBytes);
    });

    socket.on("screenshot:error", (payload: unknown) => {
      const parsed = screenshotErrorSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed screenshot:error from device ${device.id}`, { payload });
        return;
      }

      screenshotService.rejectResponse(device.id, parsed.data.requestId, parsed.data.error);
    });

    // Live-view frames: a binary payload prefixed with the 36-byte session
    // id (see stream.service.ts). Relayed straight to dashboard viewers.
    socket.on("stream:frame", (framed: unknown) => {
      if (!Buffer.isBuffer(framed)) {
        logger.error(`Received non-buffer stream:frame from device ${device.id}`);
        return;
      }
      streamService.handleAgentFrame(device.id, framed);
    });

    socket.on("video:answer", (payload: unknown) => {
      const parsed = videoAnswerSchema.safeParse(payload);
      if (!parsed.success) {
        logger.error(`Received malformed video:answer from device ${device.id}`);
        return;
      }
      streamService.resolveVideoAnswer(device.id, parsed.data);
    });

    socket.on("disconnect", () => {
      logger.info(`Agent disconnected: ${device.name} (${device.id})`);

      // A fast reconnect (e.g. the agent's force-reconnect-on-failed-emit
      // path) can already have a newer socket registered by the time this
      // fires - if so, this disconnect is stale and must not mark the device
      // offline, NOR reset the live-view state, for a device that is, in
      // fact, still connected (and possibly streaming) via that newer socket.
      if (!presence.disconnected(device.id, socket.id)) {
        logger.info(`Ignoring stale disconnect for device ${device.id} (superseded by a newer connection)`);
        return;
      }

      // The current agent really dropped; reset live-view state so a later
      // viewer request starts a fresh session against the reconnected agent.
      streamService.handleAgentDisconnected(device.id);

      deviceRepository.setOnlineStatus(device.id, false).catch((err: unknown) => {
        logger.error(`Failed to mark device ${device.id} offline`, { error: err instanceof Error ? err.message : err });
      });
      broadcastDeviceStatus(device.orgId, device.id, false);
    });
  });
}
