import { useEffect, useState } from "react";
import {
  averageRgbaFill,
  coverSrcEmpty,
  initialCoverFillState,
  SHARE_CARD_WASH,
  SHARE_FILL_SAMPLE_SIZE,
  SHARE_FILL_TARGET_LUMINANCE,
} from "./ShareCardFill.model.js";

export { SHARE_CARD_WASH };

/** Darken an average cover color just enough that white text stays readable. */
export const mixCoverFillColor = (red: number, green: number, blue: number): string => {
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  const scale = luminance > SHARE_FILL_TARGET_LUMINANCE ? SHARE_FILL_TARGET_LUMINANCE / luminance : 1;
  const nextRed = Math.round(Math.min(255, Math.max(0, red * scale)));
  const nextGreen = Math.round(Math.min(255, Math.max(0, green * scale)));
  const nextBlue = Math.round(Math.min(255, Math.max(0, blue * scale)));
  return `rgb(${nextRed}, ${nextGreen}, ${nextBlue})`;
};

/**
 * Average a painted image into a solid fill color.
 *
 * @param image Decoded cover image.
 */
export const sampleImageFillColor = (image: HTMLImageElement): string | null => {
  if (image.naturalWidth <= 0 || image.naturalHeight <= 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_FILL_SAMPLE_SIZE;
  canvas.height = SHARE_FILL_SAMPLE_SIZE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  try {
    context.drawImage(image, 0, 0, SHARE_FILL_SAMPLE_SIZE, SHARE_FILL_SAMPLE_SIZE);
    const { data } = context.getImageData(0, 0, SHARE_FILL_SAMPLE_SIZE, SHARE_FILL_SAMPLE_SIZE);
    return averageRgbaFill(data);
  } catch {
    return null;
  }
};

/**
 * Load a cover URL and sample it into a solid fill.
 *
 * @param src Cover URL already safe to paint in the renderer.
 */
export const loadCoverFillColor = async (src: string): Promise<string | null> => {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  try {
    if (!(image.complete && image.naturalWidth > 0)) await image.decode();
  } catch {
    return null;
  }
  return sampleImageFillColor(image);
};

/**
 * Sample the cover into a solid background, falling back to the default wash.
 *
 * @param src Cover URL printed on the prompt card.
 */
export const useCoverFillColor = (src?: string | null): { color: string; ready: boolean } => {
  const cover = src?.trim() || "";
  const [state, setState] = useState(() => initialCoverFillState(src));
  useEffect(() => {
    if (coverSrcEmpty(src)) {
      setState({ color: SHARE_CARD_WASH, ready: true });
      return;
    }
    let cancelled = false;
    setState((current) => ({ color: current.color, ready: false }));
    void loadCoverFillColor(cover).then((color) => {
      if (!cancelled) {
        setState({ color: color ?? SHARE_CARD_WASH, ready: true });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cover, src]);
  return state;
};
