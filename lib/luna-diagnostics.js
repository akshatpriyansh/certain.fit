import { createPublicKey } from "node:crypto";
import { CompactEncrypt } from "jose";

export const lunaModel = "gpt-6-luna";

export function redactLuna(key, value) {
  if (/^(?:authorization|headers?|api[_-]?key|password|access[_-]?token|retryKey|lease)$/i.test(key)) return "[redacted]";
  if (typeof value !== "string") return value;
  return value.replace(/\b(?:Bearer\s+\S+|sk-[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi, "[redacted]");
}

// Never retain the provider envelope: it can echo instructions, inputs and unrelated metadata.
export function captureLunaOutput(trace, envelope) {
  if (/^resp_[\da-z_-]{1,120}$/i.test(envelope?.id)) trace.responseId = envelope.id;
  const usage = envelope?.usage;
  const input = usage?.input_tokens_details;
  const writes = input?.cache_write_tokens_details;
  trace.usage = Object.fromEntries(Object.entries({
    input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, total_tokens: usage?.total_tokens,
    cached_tokens: input?.cached_tokens, cache_write_tokens: input?.cache_write_tokens,
    ttl_30m_tokens: writes?.ttl_30m_tokens, ttl_12h_tokens: writes?.ttl_12h_tokens,
  }).filter(([, value]) => Number.isSafeInteger(value)));
  if (envelope?.service_tier && envelope.service_tier !== "default") trace.nonstandardTier = true;
  const message = Array.isArray(envelope?.output) && envelope.output.findLast(part => part?.type === "message");
  const content = Array.isArray(message?.content) && message.content.find(part => part?.type === "output_text" || part?.type === "refusal");
  const text = content?.text ?? content?.refusal;
  if (typeof text !== "string" || !text) {
    trace.issue = { reason: envelope?.status === "incomplete" ? "incomplete_response" : "missing_output" };
    return;
  }
  if (text.length > 18000) {
    trace.output = text.slice(0, 18000);
    trace.truncated = true;
    trace.issue = { reason: "oversized_output" };
    return;
  }
  try {
    trace.output = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    trace.output = text;
    trace.issue = { reason: "invalid_json" };
  }
  if (envelope.status === "incomplete") trace.issue = { reason: "incomplete_response" };
  if (content.type === "refusal") trace.issue = { reason: "refusal" };
}

export function diagnosticPublicKey(encoded) {
  const key = createPublicKey({ key: Buffer.from(encoded, "base64"), format: "der", type: "spki" });
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails.modulusLength < 2048) {
    throw new Error("Invalid Luna diagnostics public key.");
  }
  return key;
}

export function hostedLunaDiagnostics(rest, owner, defer, env = process.env) {
  const encoded = env.LUNA_DIAGNOSTICS_PUBLIC_KEY;
  if (!encoded) return;
  const save = async event => {
    const ciphertext = await new CompactEncrypt(Buffer.from(JSON.stringify(event, redactLuna)))
      .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM" })
      .encrypt(diagnosticPublicKey(encoded));
    await rest("rpc/record_luna_response", { method: "POST", signal: AbortSignal.timeout(5000), body: {
      p_owner: event.jobId ? null : owner, p_job_id: event.jobId ?? null, p_ciphertext: ciphertext,
    } });
  };
  // Diagnostics must never turn a completed, possibly billed request into a retry.
  return event => defer(save(event).catch(() => console.warn("Could not save the encrypted Luna diagnostic.")));
}
