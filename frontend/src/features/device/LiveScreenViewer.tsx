import { useCallback, useEffect, useRef, useState } from "react";
import type { DeviceRef } from "@/api/paths";
import { Icon } from "@/components/ui/Icon";
import { AnnotationOverlay } from "@/features/device/AnnotationOverlay";
import { useScreenStream } from "@/features/device/useScreenStream";
import type { VideoStats } from "@/features/device/videoConnection";

interface LiveScreenViewerProps {
  deviceRef: DeviceRef;
  isConnected: boolean;
}

/// Longer than any gap between pictures on a working connection.
const STALE_AFTER_SECONDS = 3;

/// The current picture of a playing video, as an image URL the caller must
/// revoke.
async function captureStill(video: HTMLVideoElement): Promise<string | null> {
  if (!video.videoWidth) return null;
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d")?.drawImage(video, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? URL.createObjectURL(blob) : null;
}

/// "30 fps · 1080p · 24 ms", and how the picture is getting here.
function describe(fps: number, stats: VideoStats | null): { text: string; title: string } {
  if (!stats) {
    return {
      text: `${fps.toFixed(1)} fps · Basic view`,
      title: "Live video wasn't possible on this connection, so this is the slower backup view.",
    };
  }
  const parts = [`${Math.round(fps)} fps`];
  if (stats.height) parts.push(`${stats.height}p`);
  if (stats.roundTripMs !== null) parts.push(`${stats.roundTripMs} ms`);
  return {
    text: parts.join(" · "),
    title: stats.relayed ? "Live video through a relay" : "Live video, straight from the laptop",
  };
}

/// Live screen view panel for the Device page: the laptop's whole screen, as
/// video where possible. View-only, with no input sent back. Controls float
/// over the picture; the badge in the corner tells a stalled view from a
/// slow one.
export function LiveScreenViewer({ deviceRef, isConnected }: LiveScreenViewerProps) {
  const { videoStream, videoStats, frameUrl, isStreaming, isStarting, error, fps, secondsSinceFrame, start, stop } =
    useScreenStream(deviceRef);
  const video = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const hasPicture = videoStream !== null || frameUrl !== null;
  const stale = isStreaming && secondsSinceFrame > STALE_AFTER_SECONDS;
  const badge = describe(fps, videoStats);

  useEffect(() => {
    if (video.current) video.current.srcObject = videoStream;
  }, [videoStream]);

  // Nothing left to show full screen once the view ends.
  useEffect(() => {
    if (!isStreaming) setExpanded(false);
  }, [isStreaming]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  async function annotate(): Promise<void> {
    if (videoStream && video.current) setStill(await captureStill(video.current));
    else if (frameUrl) setStill(frameUrl);
  }

  const closeAnnotation = useCallback(() => {
    // A frame's own URL is revoked by the stream when the next one arrives.
    if (still && still !== frameUrl) URL.revokeObjectURL(still);
    setStill(null);
  }, [still, frameUrl]);

  return (
    <div className="flex flex-col gap-sm">
      <div className="flex items-center justify-between px-xs">
        <span className="font-mono text-label-mono uppercase tracking-widest text-on-surface-variant">Live Screen</span>
        <div className="flex items-center gap-xs">
          <span className={`h-2 w-2 rounded-full ${isStreaming ? (stale ? "bg-warning" : "animate-pulse bg-error") : "bg-outline"}`} />
          <span className="font-mono text-label-mono text-on-surface-variant">
            {isStreaming ? (stale ? "Stalled" : "Viewing") : "Idle"}
          </span>
        </div>
      </div>

      <div
        className={
          expanded
            ? "fixed inset-0 z-50 bg-black"
            : "relative aspect-video w-full overflow-hidden rounded-xl bg-black/70 ring-1 ring-white/5"
        }
      >
        {videoStream && (
          <video ref={video} autoPlay muted playsInline aria-label="Live screen" className="h-full w-full object-contain" />
        )}
        {!videoStream && frameUrl && <img src={frameUrl} alt="Live screen" className="h-full w-full object-contain" />}
        {!hasPicture && (
          <div className="flex h-full w-full flex-col items-center justify-center gap-sm text-on-surface-variant">
            <Icon
              name={isStreaming || isStarting ? "hourglass_empty" : "cast"}
              size={36}
              className={isStreaming || isStarting ? "animate-pulse" : ""}
            />
            <span className="text-body-sm">
              {isStreaming ? "Waiting for the first picture…" : isStarting ? "Connecting to the laptop…" : "Live view is off"}
            </span>
            {!isStreaming && (
              <button
                type="button"
                disabled={!isConnected || isStarting}
                onClick={start}
                className="mt-sm flex items-center gap-xs rounded-xl bg-primary px-md py-sm font-mono text-label-mono uppercase tracking-wider text-on-primary transition-colors active:scale-[0.98] disabled:opacity-50 hover:bg-primary/90"
              >
                <Icon name="play_arrow" size={18} />
                {isStarting ? "Starting…" : isConnected ? "Start live view" : "Device offline"}
              </button>
            )}
          </div>
        )}

        {/* Live / stats badge */}
        {isStreaming && hasPicture && (
          <div
            title={badge.title}
            className={`absolute left-sm flex items-center gap-xs rounded-full bg-black/60 px-base py-1 backdrop-blur-sm ${
              expanded ? "top-[calc(env(safe-area-inset-top)+1rem)]" : "top-sm"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-warning" : "animate-pulse bg-error"}`} />
            <span className="font-mono text-[10px] uppercase tracking-wider text-white">
              {stale ? `${secondsSinceFrame.toFixed(0)}s stale` : badge.text}
            </span>
          </div>
        )}

        {/* Floating control bar */}
        {hasPicture && (
          <div
            className={`absolute inset-x-0 bottom-0 flex items-center justify-center gap-sm bg-gradient-to-t from-black/70 to-transparent p-sm ${
              expanded ? "pb-[calc(env(safe-area-inset-bottom)+0.75rem)]" : ""
            }`}
          >
            <FrameButton icon="stop" label="Stop" onClick={stop} />
            <FrameButton icon="edit" label="Annotate" onClick={() => void annotate()} />
            {expanded ? (
              <FrameButton icon="fullscreen_exit" label="Exit full screen" onClick={() => setExpanded(false)} />
            ) : (
              <FrameButton icon="fullscreen" label="Full screen" onClick={() => setExpanded(true)} />
            )}
          </div>
        )}
      </div>

      {error && <span className="px-xs text-body-sm text-error">{error}</span>}
      {stale && (
        <span className="px-xs text-body-sm text-warning">
          No new picture is arriving. The laptop may be locked, asleep or asking for administrator permission.
        </span>
      )}
      <span className="px-xs text-body-sm text-on-surface-variant">View-only · no input is sent to the laptop</span>

      {still && <AnnotationOverlay deviceId={deviceRef.deviceId} imageUrl={still} onClose={closeAnnotation} />}
    </div>
  );
}

function FrameButton({
  icon,
  label,
  onClick,
}: {
  icon: "stop" | "edit" | "fullscreen" | "fullscreen_exit";
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="flex items-center gap-xs rounded-lg bg-white/10 px-base py-1.5 font-mono text-[10px] uppercase tracking-wider text-white backdrop-blur-sm transition-colors hover:bg-white/20"
    >
      <Icon name={icon} size={16} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
