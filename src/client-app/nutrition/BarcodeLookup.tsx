import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Camera, ImageUp, Keyboard, LoaderCircle, ScanBarcode } from "lucide-react";
import { observe, type MealFlow } from "../app-host";
import { frameReader, readBarcodePhoto } from "./barcode-camera";
import { lookupBarcode, validBarcode } from "./catalog";
import type { Food } from "./model";

function cameraError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "Allow camera access in Settings, then try again or enter the barcode.";
    }
    if (error.name === "NotFoundError") return "No camera found. Enter the barcode or choose a saved image.";
    if (error.name === "NotReadableError") return "Camera busy. Close other camera apps and try again.";
  }
  return "Couldn’t start the scanner. Try again or enter the barcode.";
}

type ScanOutcome = "denied" | "unavailable" | "no_result" | "invalid";
function LiveCamera({ onRead, onStop }: { onRead: (value: string) => void; onStop: (message?: string, outcome?: ScanOutcome) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const preview = video.current;
    const target = guide.current;
    if (!preview || !target) return;
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: number;
    function stop() {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(timer);
      stream?.getVideoTracks()[0]?.removeEventListener("ended", interrupt);
      stream?.getTracks().forEach(track => track.stop());
      preview.pause();
      preview.srcObject = null;
    }
    function interrupt() {
      if (stopped) return;
      stop();
      onStop("Camera paused. Tap Scan again to resume.");
    }
    function visibility() {
      if (document.hidden) interrupt();
    }
    async function start() {
      if (document.hidden) { interrupt(); return; }
      if (!navigator.mediaDevices?.getUserMedia) {
        onStop("Live scanning isn’t available here. Enter the barcode or choose a saved image.", "unavailable");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (stopped) { stream.getTracks().forEach(track => track.stop()); return; }
        const [track] = stream.getVideoTracks();
        if (!track || track.readyState === "ended") { interrupt(); return; }
        track.addEventListener("ended", interrupt, { once: true });
        preview.muted = true;
        preview.srcObject = stream;
        timer = window.setTimeout(interrupt, 10000);
        await preview.play();
        if (stopped) return;
        const read = await frameReader(preview, target);
        if (stopped) return;
        window.clearTimeout(timer);
        preview.addEventListener("pause", interrupt);
        setReady(true);
        async function scan() {
          if (stopped) return;
          try {
            const code = await read();
            if (stopped) return;
            if (code) {
              stop();
              onRead(code);
            } else {
              timer = window.setTimeout(scan, 120);
            }
          } catch {
            if (stopped) return;
            stop();
            onStop("Couldn’t read the camera feed. Try again or enter the barcode.", "unavailable");
          }
        }
        void scan();
      } catch (error) {
        if (stopped) return;
        stop();
        const denied = error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name);
        onStop(cameraError(error), denied ? "denied" : "unavailable");
      }
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", interrupt);
    preview.addEventListener("error", interrupt);
    void start();
    return () => {
      window.removeEventListener("pagehide", interrupt);
      document.removeEventListener("visibilitychange", visibility);
      preview.removeEventListener("error", interrupt);
      preview.removeEventListener("pause", interrupt);
      stop();
    };
  }, [onRead, onStop]);

  return <>
    <div className="nt-camera">
      <video ref={video} autoPlay muted playsInline aria-label="Live barcode camera" />
      <div ref={guide} className="nt-barcode-target" aria-hidden="true"><i /></div>
    </div>
    <p className="nt-scan-status" role="status">
      {ready ? "Centre the barcode in the frame. It scans automatically." : "Starting camera…"}
    </p>
    <button type="button" className="ca-button ca-button-secondary" onClick={() => onStop()}>
      <Keyboard aria-hidden="true" /> Enter barcode instead
    </button>
  </>;
}

export default function BarcodeLookup({ onFood, onManual, startLive, flow }: {
  onFood: (food: Food) => void; onManual: () => void; startLive: boolean; flow: MealFlow;
}) {
  const [code, setCode] = useState("");
  const [mode, setMode] = useState<"camera" | "manual" | "photo" | "lookup">(startLive ? "camera" : "manual");
  const [error, setError] = useState("");
  const request = useRef<AbortController>();
  const onFoodRef = useRef(onFood);
  onFoodRef.current = onFood;

  useEffect(() => () => {
    request.current?.abort();
    request.current = undefined;
  }, []);

  const manual = useCallback((message = "", outcome?: ScanOutcome) => {
    if (outcome) observe("meal_result", { ...flow, method: "barcode", outcome });
    setError(message);
    setMode("manual");
  }, [flow]);

  const find = useCallback(async (input: string | File) => {
    if (request.current) return;
    setError("");
    const controller = new AbortController();
    request.current = controller;
    let timer: number;
    try {
      let value: string;
      if (typeof input === "string") value = input;
      else {
        if (input.size > 12 * 1024 * 1024) { manual("Choose a barcode image under 12 MB.", "invalid"); return; }
        setMode("photo");
        try {
          value = await readBarcodePhoto(input);
        } catch {
          if (!controller.signal.aborted) manual("No readable barcode in this image. Try the camera or enter the number.", "no_result");
          return;
        }
      }
      if (controller.signal.aborted) return;
      setCode(value);
      if (!validBarcode(value)) {
        manual("Enter the full EAN or UPC number. The final digit must match the package.", "invalid");
        return;
      }
      setMode("lookup");
      timer = window.setTimeout(() => controller.abort("timeout"), 12000);
      const food = await lookupBarcode(value, controller.signal);
      if (!controller.signal.aborted) onFoodRef.current(food);
    } catch (reason) {
      if (request.current !== controller) return;
      if (controller.signal.aborted) manual("Barcode lookup timed out. Try again or use the package label.", "unavailable");
      else manual(reason instanceof TypeError ? "Can’t reach Open Food Facts. Try again or use the package label." :
        reason instanceof Error ? reason.message : "The barcode couldn’t be found.",
        reason instanceof TypeError ? "unavailable" : "no_result");
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) request.current = undefined;
    }
  }, [manual]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void find(code.replace(/[\s-]/g, ""));
  }

  return <div className="nt-stack nt-scanner">
    {mode === "camera" && <LiveCamera onRead={find} onStop={manual} />}
    {(mode === "photo" || mode === "lookup") && <div className="nt-scan-progress" role="status">
      <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" />
      {mode === "photo" ? "Reading image…" : <>Looking up product…<strong>{code}</strong></>}
    </div>}
    {mode === "manual" && <>
      {error && <p className="nt-error" role="alert">{error}</p>}
      <div className="ml-photo-actions">
        <button className="ca-button" type="button" onClick={() => setMode("camera")}>
          <Camera aria-hidden="true" /> Scan again
        </button>
        <label className="ca-button ca-button-secondary nt-file">
          <ImageUp size={17} aria-hidden="true" /> Saved image
          <input type="file" className="sr-only" accept="image/*" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void find(file);
          }} />
        </label>
      </div>
      <form className="nt-stack" onSubmit={submit}>
        <label className="nt-field">Barcode number
          <input autoComplete="off" inputMode="numeric" value={code} maxLength={24} onChange={event => setCode(event.target.value)} />
        </label>
        <button className="ca-button ca-button-secondary" type="submit" disabled={!code.trim()}>
          <ScanBarcode aria-hidden="true" /> Look up barcode
        </button>
      </form>
    </>}
    <p className="nt-muted">Package data by <a href="https://world.openfoodfacts.org/" target="_blank" rel="noreferrer">Open Food Facts</a> (ODbL). Check the package, especially serving size.</p>
    {mode === "manual" && <button className="nt-text-button" type="button" onClick={onManual}>Enter a package label manually</button>}
  </div>;
}
