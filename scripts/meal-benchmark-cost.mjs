// Standard short-context gpt-6-luna, in nano-USD per token, 22 Dec 2026.
// https://developers.openai.com/api/docs/pricing
export function lunaTurnCost({ model, nonstandardTier, usage }) {
  if (model !== "gpt-6-luna" || nonstandardTier || !usage) return null;
  const { input_tokens: input, cached_tokens: cached, output_tokens: output,
    cache_write_tokens: writes = 0, ttl_30m_tokens: short = 0, ttl_12h_tokens: long = 0 } = usage;
  if (![input, cached, output, writes, short, long].every(n => Number.isSafeInteger(n) && n >= 0) ||
      input > 272000 || cached + writes > input || short + long !== writes) return null;
  return (input - cached - writes) * 100 + cached * 10 + short * 125 + long * 250 + output * 500;
}

export function benchmarkSpend(rows) {
  const turns = rows.flatMap(row => row.billing);
  const missing = turns.filter(t => t.costNanoUSD === null).length;
  const spent = missing ? null : turns.reduce((sum, t) => sum + t.costNanoUSD, 0) / 1e9;
  const previews = rows.filter(row => row.previewMs !== undefined).length;
  return {
    missingUsageOrRate: missing, estimatedUSD: spent,
    perAttemptUSD: spent === null ? null : spent / rows.length,
    perAccuratePreviewUSD: spent === null || !previews ? null : spent / previews,
  };
}
