import { canonicalBarcode, validBarcode } from "./catalog";

const formats = ["ean_13", "ean_8", "upc_a", "upc_e", "itf"];
type Detection = { format: string; rawValue: string };
type Detector = { detect: (source: HTMLCanvasElement) => Promise<Detection[]> };
type DetectorClass = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats: () => Promise<string[]>;
};

async function deviceDetector() {
  const { BarcodeDetector } = window as Window & { BarcodeDetector?: DetectorClass };
  if (!BarcodeDetector?.getSupportedFormats) return;
  try {
    const supported = await BarcodeDetector.getSupportedFormats();
    const available = formats.filter(format => supported.includes(format));
    if (available.length) return new BarcodeDetector({ formats: available });
  } catch {
    console.warn("Device barcode reader unavailable; using the bundled reader.");
  }
}

async function barcodeReader() {
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType, NotFoundException, ChecksumException, FormatException }] =
    await Promise.all([import("@zxing/browser"), import("@zxing/library")]);
  const reader = new BrowserMultiFormatReader(new Map([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.ITF]],
  ]));
  return {
    read(canvas: HTMLCanvasElement) {
      try {
        const result = reader.decodeFromCanvas(canvas);
        return canonicalBarcode(result.getText(), result.getBarcodeFormat() === BarcodeFormat.UPC_E);
      } catch (error) {
        if (error instanceof NotFoundException || error instanceof ChecksumException || error instanceof FormatException) return;
        throw error;
      }
    },
    async photo(url: string) {
      const result = await reader.decodeFromImageUrl(url);
      return canonicalBarcode(result.getText(), result.getBarcodeFormat() === BarcodeFormat.UPC_E);
    },
  };
}

export async function readBarcodePhoto(file: File) {
  const reader = await barcodeReader();
  const url = URL.createObjectURL(file);
  try {
    return await reader.photo(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Invert the centred object-fit: cover crop, including portrait video on a wide preview.
export function barcodeRegion(videoWidth: number, videoHeight: number, view: DOMRectReadOnly, guide: DOMRectReadOnly) {
  const scale = Math.max(view.width / videoWidth, view.height / videoHeight);
  const width = guide.width / scale;
  const height = guide.height / scale;
  return {
    x: (videoWidth - view.width / scale) / 2 + (guide.left - view.left) / scale,
    y: (videoHeight - view.height / scale) / 2 + (guide.top - view.top) / scale,
    width, height,
  };
}

export async function frameReader(video: HTMLVideoElement, guide: HTMLElement) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Camera frames cannot be read on this device.");
  let detector = await deviceDetector();
  let fallback: Awaited<ReturnType<typeof barcodeReader>> | undefined;
  let attempts = 0;
  return async () => {
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight || !guide.clientWidth) return;
    const region = barcodeRegion(video.videoWidth, video.videoHeight, video.getBoundingClientRect(), guide.getBoundingClientRect());
    const width = Math.min(1280, Math.round(region.width));
    const height = Math.round(region.height * width / region.width);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.drawImage(video, region.x, region.y, region.width, region.height, 0, 0, width, height);
    if (detector) {
      try {
        const results = await detector.detect(canvas);
        for (const { format, rawValue } of results) {
          if (!formats.includes(format)) continue;
          const code = canonicalBarcode(rawValue, format === "upc_e");
          if (validBarcode(code)) return code;
        }
        // Some native readers only support a subset of retail codes.
        if (++attempts % 3) return;
      } catch {
        console.warn("Device barcode detection stopped; switching to the bundled reader.");
        detector = undefined;
      }
    }
    fallback ??= await barcodeReader();
    const code = fallback.read(canvas);
    if (code && validBarcode(code)) return code;
  };
}
