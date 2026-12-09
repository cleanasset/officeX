/**
 * Reliably copies asynchronously resolved text to the clipboard across Chrome, Safari, and Firefox.
 * Uses ClipboardItem synchronously during the user gesture when supported so async fetches
 * do not trigger NotAllowedError due to expired user activation.
 */
export async function copyAsyncTextToClipboard(
  resolveText: () => Promise<string | null>
): Promise<boolean> {
  if (typeof window === "undefined") return false;

  let resolvedValue: string | null = null;
  const textPromise = resolveText().then((val) => {
    resolvedValue = val;
    return val;
  });

  if (
    typeof ClipboardItem !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === "function"
  ) {
    try {
      const item = new ClipboardItem({
        "text/plain": textPromise.then((val) => {
          if (!val) throw new Error("Empty clipboard value");
          return new Blob([val], { type: "text/plain" });
        }),
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch {
      // Fall back to direct writeText / execCommand below
    }
  }

  const text = resolvedValue ?? (await textPromise.catch(() => null));
  if (!text) return false;

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to hidden textarea copy
  }

  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
