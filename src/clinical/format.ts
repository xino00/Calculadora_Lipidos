export function format(value: number | null, decimals = 1): string {
  return value === null || !Number.isFinite(value) ? '—' : new Intl.NumberFormat('es-ES', { maximumFractionDigits: decimals }).format(value);
}
export function formatForThreshold(
  value: number | null,
  thresholds: number | readonly number[] | null,
  baseDecimals = 1,
  maxDecimals = 2,
): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const cuts = (thresholds === null ? [] : Array.isArray(thresholds) ? thresholds : [thresholds])
    .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
  if (!cuts.length) return format(value, baseDecimals);

  const preservesSide = (candidate: number) =>
    cuts.every(t => Math.sign(candidate - t) === Math.sign(value - t));

  for (let d = baseDecimals; d <= maxDecimals; d++) {
    const factor = 10 ** d;
    const rounded = Math.round(value * factor) / factor;
    if (preservesSide(rounded)) {
      return new Intl.NumberFormat('es-ES', {
        maximumFractionDigits: d,
        minimumFractionDigits: d > baseDecimals ? d : 0,
      }).format(rounded);
    }
  }

  const factor = 10 ** maxDecimals;
  const near = cuts.find(t => Math.sign(Math.round(value * factor) / factor - t) !== Math.sign(value - t));
  const adjusted = near !== undefined && value < near
    ? Math.floor(value * factor) / factor
    : Math.ceil(value * factor) / factor;
  return new Intl.NumberFormat('es-ES', {
    maximumFractionDigits: maxDecimals,
    minimumFractionDigits: maxDecimals > baseDecimals ? maxDecimals : 0,
  }).format(adjusted);
}
/** «1.200» or «1,200» may be a thousands separator (1200) or a decimal (1,2). No field here needs 3 decimals, so it is rejected. */
export function isAmbiguousThousands(text: string): boolean {
  return /^[1-9]\d{0,2}[.,]\d{3}$/.test(text.trim());
}
export function parseNumber(text: string): number | null {
  if (!text.trim()) return null;
  if (!/^\d+(?:[.,]\d+)?$/.test(text.trim()) || isAmbiguousThousands(text)) return NaN;
  return Number(text.trim().replace(',', '.'));
}
