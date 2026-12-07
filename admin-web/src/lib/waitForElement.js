const DEFAULT_TIMEOUT = 6000;

// Un elemento puede existir en el DOM pero no ser resaltable todavía (está en
// display:none, o dentro de un bloque que aún no se pintó). getClientRects()
// vacío = no tiene caja: driver.js lo resaltaría en 0x0.
const isRenderable = (element) => Boolean(element) && element.getClientRects().length > 0;

// Espera a que `selector` exista en el DOM y tenga caja (ver isRenderable).
// Resuelve con el elemento, o con null si se agota el tiempo o se aborta.
// NUNCA rechaza: el tour del dashboard tiene que poder seguir aunque un ancla
// no aparezca (ver useDashboardTour.js).
export const waitForElement = (selector, { timeout = DEFAULT_TIMEOUT, signal } = {}) =>
  new Promise((resolve) => {
    if (!selector) {
      resolve(null);
      return;
    }

    const find = () => {
      const element = document.querySelector(selector);
      return isRenderable(element) ? element : null;
    };

    const immediate = find();
    if (immediate || signal?.aborted) {
      resolve(immediate);
      return;
    }

    let timeoutId = 0;
    let observer = null;

    const finish = (element) => {
      observer?.disconnect();
      window.clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onAbort);
      resolve(element);
    };

    const onAbort = () => finish(null);

    observer = new MutationObserver(() => {
      const element = find();
      if (element) finish(element);
    });

    // attributeFilter class/style/data-tour-ready: hace falta para los pasos
    // que esperan a que un contenedor deje de estar oculto o termine de cargar
    // sus datos, no solo a que se inserte en el DOM (ver data-tour-ready en
    // CrudEntityPage.jsx y SetupChecklist.jsx).
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "data-tour-ready"],
    });
    timeoutId = window.setTimeout(() => finish(null), timeout);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
