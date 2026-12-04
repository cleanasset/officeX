/**
 * Derives a clean uppercase alphanumeric prefix from a property name for unique property code generation.
 */
export function getCleanPrefixFromName(propertyName: string): string {
  const clean = (propertyName || "").trim();
  if (!clean) return "PROP";

  const words = clean.split(/[^a-zA-Z0-9]+/).filter(Boolean);

  if (words.length >= 2) {
    const initials = words.map((w) => w[0].toUpperCase()).join("");
    if (initials.length >= 2 && initials.length <= 4) {
      return initials;
    }
  }

  const firstWord = words[0] || "";
  const firstLetters = firstWord.replace(/[^a-zA-Z]/g, "").slice(0, 3).toUpperCase();
  if (firstLetters.length >= 2) {
    return firstLetters;
  }

  return (clean.replace(/[^a-zA-Z0-9]/g, "").slice(0, 3) || "PROP").toUpperCase();
}
