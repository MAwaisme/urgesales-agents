/**
 * PII filter (PRD v3, section 05 Guardrails).
 * Masks personal identifiers before text leaves our EU boundary for logging
 * or analytics. Model calls use routing by data class instead of masking.
 */
const RULES: [RegExp, string][] = [
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[email]"],
  [/(?:\+|00)\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3}[\s-]?\d{3,4}\b/g, "[phone]"],
  [/\b9[1236]\d[\s-]?\d{3}[\s-]?\d{3}\b/g, "[phone]"], // PT mobile
  [/\bPT50\s?(?:\d{4}\s?){5}\d\b/gi, "[iban]"],
  [/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}\b/g, "[iban]"],
  [/\b\d{9}\b/g, "[nif]"], // NIF / NISS-like 9 digits
  [/\b\d{8}\s?\d\s?[A-Z]{2}\d\b/g, "[cc]"], // Cartão de Cidadão
];

export function maskPII(text: string): string {
  return RULES.reduce((t, [re, rep]) => t.replace(re, rep), text);
}

/** Validates a Portuguese NIF checksum. */
export function isValidNIF(nif: string): boolean {
  const n = nif.replace(/\s/g, "");
  if (!/^[125689]\d{8}$/.test(n) && !/^(45|70|71|72|74|75|77|79|90|91|98|99)\d{7}$/.test(n)) return false;
  const digits = n.split("").map(Number);
  const sum = digits.slice(0, 8).reduce((acc, d, i) => acc + d * (9 - i), 0);
  const check = 11 - (sum % 11);
  return (check >= 10 ? 0 : check) === digits[8];
}
