import type { ModelFileSpec } from "./Model.model.js";

/**
 * DPDFNet2 for 48 kHz separates a voice from the sounds around it while it plays. Apache-2.0, 10.6 MB. It is not in
 * the catalog of the transcription, because nothing there needs it.
 *
 * The sound thread of a window reads the numbers below, so this file imports nothing at run time.
 */
export const SPEECH_DENOISE_MODEL: ModelFileSpec = {
  id: "dpdfnet2-48khz",
  role: "speech",
  group: "speech",
  fileName: "speech-enhancement/dpdfnet2_48khz_hr.onnx",
  url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/dpdfnet2_48khz_hr.onnx",
  sha256: "0b399f8a58dc4d70d8cd97541f5c39869406145193b957d00a03b66070944928",
  required: true,
};
/** The only rate that the model takes, in samples per second. */
export const SPEECH_DENOISE_SAMPLE_RATE = 48_000;
/** The model takes and gives pieces of this many samples, which last 10 ms. */
export const SPEECH_DENOISE_PIECE = 480;
/** The first sample that comes out belongs this many samples before the first one that went in. */
export const SPEECH_DENOISE_DELAY = 1920;

/** The settings of the native denoiser for a model file. One thread keeps up with sound that plays. */
export const speechDenoiseConfig = (model: string): Record<string, unknown> => ({
  model: { dpdfnet: { model }, numThreads: 1, provider: "cpu", debug: 0 },
});
