import { AgentResponseShareCard } from "@renderer/components/transcript/AgentResponseShareCard";
import { SHARE_CARD_WASH } from "@renderer/components/transcript/TranscriptShareCardChrome";
import { HiddenThumbnailProvider, RemoteImageProvider } from "@renderer/components/ui/remote-image";
import { openShareCaptureSetup } from "@renderer/legacy/RendererBinding.entry";
import { waitForShareCard } from "@renderer/lib/capture-prompt-share";
import { visibleLegacyPorts } from "@renderer/lib/ipc";
import { measureShareImageLayout } from "@renderer/lib/share-image-layout";
import { buildShareCaptureReady } from "@renderer/pages/ShareCapture.program.js";
import { ThemeProvider } from "next-themes";
import { useEffect, useRef, useState } from "react";
import type { HiddenThumbnailPort } from "@renderer/components/ui/remote-image";
import type { MermaidExportPayload } from "@shared/types/mermaid-export";
import type { ShareCaptureReadyMessage, ShareCaptureRenderMessage, ShareCardPayload } from "@shared/types/share-card";

/**
 * The hidden tree's single legacy image method, read from the raw legacy proxy at lookup time.
 */
const hiddenThumbnailPort: HiddenThumbnailPort = {
  getThumbnailPath: (url) => visibleLegacyPorts().hiddenThumbnail(url),
};

/**
 * Hidden-window page that paints one share card and reports its box to main.
 */
export function ShareCapturePage() {
  const cardRef = useRef<HTMLDivElement>(null);
  const captureRef = useRef<ReturnType<typeof openShareCaptureSetup> | null>(null);
  const [requestId, setRequestId] = useState<number | null>(null);
  const [payload, setPayload] = useState<ShareCardPayload | null>(null);

  useEffect(() => {
    document.documentElement.style.background = SHARE_CARD_WASH;
    document.body.style.margin = "0";
    document.body.style.overflow = "visible";
    document.body.style.background = SHARE_CARD_WASH;
  }, []);

  useEffect(() => {
    const capture = openShareCaptureSetup();
    captureRef.current = capture;
    /**
     * Replace the painted card when main asks for a new snapshot.
     *
     * @param args IPC args; the first value is the render message.
     */
    const onRender = (...args: unknown[]): void => {
      const message = args[0] as ShareCaptureRenderMessage;
      setRequestId(message.requestId);
      setPayload(message.payload);
    };
    capture.onCard(onRender);
    /** Export diagram bytes through the same private window without creating a share card. */
    const onMermaidExport = (...args: unknown[]): void => {
      const message = args[0] as { payload: MermaidExportPayload; requestId: number };
      void import("@renderer/lib/mermaid-export")
        .then(({ renderMermaidExport }) => renderMermaidExport(message.payload))
        .then((diagram) => {
          capture.ready({
            requestId: message.requestId,
            width: diagram.width,
            height: diagram.height,
            diagram,
          } satisfies ShareCaptureReadyMessage);
        })
        .catch((error: unknown) => {
          capture.ready({
            requestId: message.requestId,
            width: 0,
            height: 0,
            error: error instanceof Error ? error.message : String(error),
          } satisfies ShareCaptureReadyMessage);
        });
    };
    const mermaidSubscription = capture.onMermaid(onMermaidExport);
    capture.ready({ requestId: 0, width: 0, height: 0 });
    return () => {
      // As before, the card removal names the raw callback and leaves its wrapper installed.
      capture.removeCard(onRender);
      capture.removeMermaid(mermaidSubscription);
      capture.release();
    };
  }, []);

  useEffect(() => {
    if (requestId == null || !payload) {
      return;
    }
    const node = cardRef.current;
    if (!node) {
      return;
    }
    let cancelled = false;
    void (async () => {
      await waitForShareCard(node);
      if (cancelled) {
        return;
      }
      const rect = node.getBoundingClientRect();
      const ready = buildShareCaptureReady({
        height: rect.height,
        layout: measureShareImageLayout(node),
        requestId,
        width: rect.width,
      });
      captureRef.current?.ready(ready);
    })();
    return () => {
      cancelled = true;
    };
  }, [payload, requestId]);

  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
      <HiddenThumbnailProvider port={hiddenThumbnailPort}>
        <RemoteImageProvider>
          <div data-share-capture-stage="" style={{ overflow: "hidden" }}>
            {/* Offscreen windows use a 1x display scale; retain a sharp 2x export locally. */}
            <div style={{ zoom: 2 }}>
              {payload ? <AgentResponseShareCard cardRef={cardRef} payload={payload} /> : null}
            </div>
          </div>
        </RemoteImageProvider>
      </HiddenThumbnailProvider>
    </ThemeProvider>
  );
}
