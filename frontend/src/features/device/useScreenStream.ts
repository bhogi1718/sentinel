import { useCallback, useEffect, useRef, useState } from "react";
import type { DeviceRef } from "@/api/paths";
import { useSocket } from "@/realtime/useSocket";
import { openVideo, readVideoStats } from "./videoConnection";
import type { VideoStats } from "./videoConnection";

interface StreamStartAck {
  success: boolean;
  error?: string;
}

/// A dropped video connection is reopened this many times before settling
/// for frames.
const MAX_VIDEO_RETRIES = 2;
/// How long a video connection may be interrupted before it is reopened.
/// Brief interruptions recover by themselves.
const INTERRUPTED_MS = 4_000;

/// Drives one device's live screen view. start() asks for video - a direct
/// connection from the laptop to this browser - and, where that isn't
/// possible, falls back to still frames relayed over the dashboard's
/// Socket.IO connection. The backend authorizes either.
///
/// The view follows the dashboard's own connection: the server ends it when
/// that drops (at the latest when the access token expires, every 15
/// minutes), so it is reopened when the connection is back. Stops on unmount,
/// so leaving the page tells the laptop to stop capturing.
export function useScreenStream({ orgId, deviceId }: DeviceRef) {
  const { socket, isConnected } = useSocket();
  const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
  const [videoStats, setVideoStats] = useState<VideoStats | null>(null);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fps, setFps] = useState(0);
  const [secondsSinceFrame, setSecondsSinceFrame] = useState(0);
  const currentUrl = useRef<string | null>(null);
  const frameTimes = useRef<number[]>([]);
  const lastFrameAt = useRef<number>(0);
  const peer = useRef<RTCPeerConnection | null>(null);
  /// Whether the user wants to be watching.
  const wanted = useRef(false);
  /// The latest attempt to start; an earlier one that finishes is discarded.
  const attempt = useRef(0);
  const starting = useRef(false);
  const videoFailures = useRef(0);

  const closeVideo = useCallback(() => {
    peer.current?.close();
    peer.current = null;
    setVideoStream(null);
    setVideoStats(null);
  }, []);

  const clearFrame = useCallback(() => {
    if (currentUrl.current) {
      URL.revokeObjectURL(currentUrl.current);
      currentUrl.current = null;
    }
    setFrameUrl(null);
  }, []);

  /// Ends the attempt and everything shown; doesn't tell the server.
  const reset = useCallback(() => {
    wanted.current = false;
    starting.current = false;
    attempt.current++;
    closeVideo();
    clearFrame();
    setIsStarting(false);
    setIsStreaming(false);
  }, [closeVideo, clearFrame]);

  const run = useCallback(async () => {
    if (!socket) return;
    const target = { orgId, deviceId };
    const id = ++attempt.current;
    const isCurrent = () => wanted.current && attempt.current === id;
    starting.current = true;
    setIsStarting(true);
    setError(null);

    if (videoFailures.current <= MAX_VIDEO_RETRIES) {
      try {
        const { peer: opened, stream } = await openVideo(socket, target);
        if (!isCurrent()) {
          opened.close();
          return;
        }
        // The previous picture stays up until this replaces it.
        peer.current?.close();
        peer.current = opened;
        lastFrameAt.current = performance.now();
        setVideoStream(stream);
        clearFrame();
        starting.current = false;
        setIsStarting(false);
        setIsStreaming(true);

        let interrupted: number | undefined;
        const reopen = () => {
          if (peer.current !== opened || !isCurrent()) return;
          videoFailures.current++;
          void run();
        };
        opened.addEventListener("connectionstatechange", () => {
          window.clearTimeout(interrupted);
          if (opened.connectionState === "failed") reopen();
          if (opened.connectionState === "disconnected") interrupted = window.setTimeout(reopen, INTERRUPTED_MS);
        });
        return;
      } catch {
        // Expected on networks that block it and for older agents: frames
        // below work everywhere, and report why if they don't either.
        if (!isCurrent()) return;
      }
    }

    let ack: StreamStartAck;
    try {
      ack = (await socket.timeout(15_000).emitWithAck("stream:start", target)) as StreamStartAck;
    } catch {
      ack = { success: false, error: "The server didn't answer" };
    }
    if (!isCurrent()) return;
    if (!ack.success) {
      reset();
      setError(ack.error ?? "Failed to start live view");
      return;
    }
    closeVideo();
    lastFrameAt.current = performance.now();
    starting.current = false;
    setIsStarting(false);
    setIsStreaming(true);
  }, [socket, orgId, deviceId, clearFrame, closeVideo, reset]);

  const start = useCallback(() => {
    if (!socket || !isConnected) {
      setError("Not connected to the server");
      return;
    }
    wanted.current = true;
    videoFailures.current = 0;
    void run();
  }, [socket, isConnected, run]);

  const stop = useCallback(() => {
    socket?.emit("stream:stop", { deviceId });
    reset();
  }, [socket, deviceId, reset]);

  // Incoming frames, server-pushed state, and picking the view back up after
  // the dashboard's connection was renewed.
  useEffect(() => {
    if (!socket) return;

    const onFrame = (data: ArrayBuffer) => {
      // Frames still on their way after a stop or a switch to video.
      if (!wanted.current || peer.current) return;
      const url = URL.createObjectURL(new Blob([data], { type: "image/jpeg" }));
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current);
      currentUrl.current = url;
      setFrameUrl(url);

      // Frame-rate estimate from the spacing of the last several frames.
      const now = performance.now();
      lastFrameAt.current = now;
      setSecondsSinceFrame(0);
      const times = frameTimes.current;
      times.push(now);
      if (times.length > 10) times.shift();
      if (times.length >= 2) {
        const span = (times[times.length - 1] - times[0]) / 1000;
        if (span > 0) setFps((times.length - 1) / span);
      }
    };

    // stream:state is announced to the whole organization; only this
    // device's state matters here. (Frames need no such check - the server
    // only sends a socket the frames of the device it is viewing.) While
    // starting, the server's reply decides instead: a video attempt that
    // fails ends its session just before frames start a new one.
    const onState = (payload: { deviceId: string; active: boolean }) => {
      if (payload.deviceId !== deviceId || payload.active || starting.current) return;
      reset();
    };

    const onReconnected = () => {
      if (wanted.current) void run();
    };

    socket.on("stream:frame", onFrame);
    socket.on("stream:state", onState);
    socket.on("connect", onReconnected);
    return () => {
      socket.off("stream:frame", onFrame);
      socket.off("stream:state", onState);
      socket.off("connect", onReconnected);
    };
  }, [socket, deviceId, reset, run]);

  // Once a second: how the video is doing, and how long ago the last picture
  // arrived, so a stalled view is visible rather than looking frozen-but-live.
  useEffect(() => {
    if (!isStreaming) return;
    let decoded: number | null = null;
    let readAt = performance.now();
    const id = setInterval(() => {
      void (async () => {
        const reading = peer.current;
        const stats = reading ? await readVideoStats(reading).catch(() => null) : null;
        const now = performance.now();
        if (stats && reading === peer.current) {
          if (decoded !== null && stats.framesDecoded >= decoded) {
            setFps(((stats.framesDecoded - decoded) * 1000) / (now - readAt));
          }
          if (stats.framesDecoded !== decoded) lastFrameAt.current = now;
          decoded = stats.framesDecoded;
          readAt = now;
          setVideoStats(stats);
        }
        setSecondsSinceFrame((now - lastFrameAt.current) / 1000);
      })();
    }, 1000);
    return () => clearInterval(id);
  }, [isStreaming]);

  // Leaving the page (or signing out) stops the laptop's capture and frees
  // the last frame's memory.
  useEffect(() => {
    return () => {
      if (wanted.current) socket?.emit("stream:stop", { deviceId });
      reset();
    };
  }, [socket, deviceId, reset]);

  // Reset stats when a stream ends.
  useEffect(() => {
    if (!isStreaming) {
      setFps(0);
      setSecondsSinceFrame(0);
      frameTimes.current = [];
    }
  }, [isStreaming]);

  return { videoStream, videoStats, frameUrl, isStreaming, isStarting, error, fps, secondsSinceFrame, start, stop };
}
