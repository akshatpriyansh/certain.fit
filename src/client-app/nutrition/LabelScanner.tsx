import { useEffect, useRef, useState } from "react";
import { Camera, ImageUp } from "lucide-react";
import { mealInputBridge, observe, type MealFlow } from "../app-host";
import { ManualFood } from "./FoodPicker";
import { readNutritionLabel, type LabelReading } from "./nutrition-label";
import type { Food } from "./model";

export default function LabelScanner({ initialName, onFood, flow }: {
  initialName: string; onFood: (food: Food) => void; flow: MealFlow;
}) {
  const [reading, setReading] = useState<LabelReading>();
  const [photo, setPhoto] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<string>();
  const reader = useRef<FileReader>();

  useEffect(() => () => {
    const id = active.current;
    active.current = undefined;
    reader.current?.abort();
    if (id) mealInputBridge()?.postMessage({ action: "cancel", id }).catch(() => console.warn("Label scan cancellation failed."));
  }, []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);

  async function scan(file: File) {
    if (active.current) return;
    const host = mealInputBridge();
    setError("");
    setReading(undefined);
    setPhoto("");
    if (!host) { setError("Label scanning needs the iPhone app. You can enter the values manually."); return; }
    if (file.size > 12 * 1024 * 1024 || !file.size || !file.type.startsWith("image/")) {
      setError("Choose a label photo up to 12 MB.");
      return;
    }
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setPhoto(URL.createObjectURL(file));
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const input = new FileReader();
        reader.current = input;
        input.onerror = input.onabort = () => reject(new Error("Couldn’t open that photo. Choose another image."));
        input.onload = () => resolve(String(input.result).split(",")[1]);
        input.readAsDataURL(file);
      });
      if (active.current !== id) return;
      const lines = await host.postMessage({ action: "scanLabel", id, photo: encoded });
      if (active.current === id) setReading(readNutritionLabel(lines));
    } catch (reason) {
      if (active.current === id) {
        observe("meal_result", { ...flow, method: "label", outcome: "no_result" });
        setError(reason instanceof Error ? reason.message : "Couldn’t read the label. Retake the photo or enter it manually.");
      }
    } finally {
      if (active.current === id) {
        reader.current = undefined;
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  return <>
    <p className="nt-muted">Include the nutrition table and serving size. The photo stays on your device.</p>
    <div className="ml-photo-actions">
      {["Take photo", "Choose photo"].map((title, index) =>
        <label key={title} className={`ca-button nt-file${index ? " ca-button-secondary" : ""}`}>
          {index ? <ImageUp size={18} /> : <Camera size={18} />}{title}
          <input className="sr-only" type="file" accept="image/*" capture={index ? undefined : "environment"}
            disabled={busy} onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void scan(file);
            }} />
        </label>)}
    </div>
    {photo && <img className="ml-label-photo" alt="Nutrition label to check" src={photo} />}
    {busy && <p role="status">Reading the label…</p>}
    {error && <p className="nt-error" role="alert">{error}</p>}
    {reading ? <ManualFood initialName={initialName || reading.name} reading={reading} onFood={onFood} /> :
      !busy && <button className="ml-link" onClick={() => {
        setError("");
        setReading({ name: "", values: {} });
      }}>Enter label manually</button>}
  </>;
}
