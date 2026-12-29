// Presentation-only, first-party integration. Never grants a user permission.
// The frame gets a fresh, in-memory Supabase session. No auth data is exchanged
// with DaHomey; the existing route guards and tenant policies remain in force.
export const DAHOMEY_ORIGIN = 'https://dahomey.app';
export const DAHOMEY_FRAME = 'dahomey-glee-tools-v1';
export function isToolPath(path: string): boolean {
  return /^\/studio(?:\/sessions\/[^/]+|\/videos(?:\/[^/]+)?)?\/?$/.test(path) ||
    /^\/dashboard\/(?:reading-music|sight-reading\/editor(?:\/[^/]+)?)\/?$/.test(path);
}
export function isEmbedContext(input: { framed: boolean; name: string; referrer: string; origin: string }): boolean {
  if (!input.framed || input.name !== DAHOMEY_FRAME) return false;
  // A full navigation within the embedded app may have a same-origin or empty
  // referrer. The frame name is only a cosmetic/storage-isolation switch,
  // never proof of identity. The server must independently enforce ancestors.
  if (!input.referrer) return true;
  try {
    const ref = new URL(input.referrer).origin;
    return ref === DAHOMEY_ORIGIN || ref === input.origin;
  } catch { return false; }
}
export const dahomeyEmbedded = typeof window !== 'undefined' && isEmbedContext({
  framed: window.parent !== window, name: window.name,
  referrer: document.referrer, origin: window.location.origin,
});
if (dahomeyEmbedded) {
  window.addEventListener('message', event => {
    if (event.origin !== DAHOMEY_ORIGIN || event.source !== window.parent ||
      event.data?.type !== 'dahomey-glee-probe' || event.data?.version !== 1) return;
    window.parent.postMessage({ type: 'gleeworld-dahomey-ready', version: 1 }, DAHOMEY_ORIGIN);
  });
}
