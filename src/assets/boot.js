// What happens when THUMDER does not start (loaded by index.html before the application, which may not arrive).
//
// Each deployment deletes the files of the one before. A browser that kept the page of the old one asks for files that do
// not exist any more, and it stayed in «Loading...» for ever: the page is asked for again, once. If that is not enough, or
// the browser does not let THUMDER start (without storage, for example), it says so.
(() => {
  const RELOADED = "thumder_reloaded";
  const EVERY = 60_000;
  const PATIENCE = 20_000;
  const TEXTS = {
    es: ["THUMDER no ha podido arrancar", "Comprueba la conexión y vuelve a intentarlo.", "Volver a cargar"],
    en: ["THUMDER could not start", "Check the connection and try again.", "Load again"],
  };
  let failure = "";

  const loader = () => document.querySelector("app-root > .loader");

  /** Asks for the page again (or goes to `url`), unless it was just done: it never loops. Says whether it does it */
  const reload = (url) => {
    if (navigator.onLine === false) return false;
    try {
      if (Date.now() - Number(sessionStorage.getItem(RELOADED)) < EVERY) return false;
      sessionStorage.setItem(RELOADED, String(Date.now()));
    } catch {
      // Without storage it cannot be known whether it was already done
      return false;
    }
    if (url) location.assign(url);
    else location.reload();
    return true;
  };

  const explain = () => {
    const element = loader();
    if (!element) return;
    const [title, help, again] = TEXTS[navigator.language.startsWith("es") ? "es" : "en"];
    const box = document.createElement("div");
    box.className = "boot-error";
    box.setAttribute("role", "alert");
    const add = (tag, text) => {
      const child = document.createElement(tag);
      child.textContent = text;
      box.append(child);
      return child;
    };
    add("h1", title);
    add("p", help);
    if (failure) add("code", failure);
    add("button", again).addEventListener("click", () => location.reload());
    element.replaceWith(box);
  };

  // The files of the page that do not arrive: their errors do not bubble, so they are listened to in the capture
  addEventListener(
    "error",
    (event) => {
      const element = event.target;
      if (element instanceof HTMLScriptElement || element instanceof HTMLLinkElement) {
        const url = element.src || element.href;
        // Only the files of the build, not the ones of others (Firebase, Analytics)
        if (!loader() || !url.startsWith(document.baseURI) || !/\.(js|css)$/.test(url)) return;
        failure = url.slice(document.baseURI.length);
        if (!reload()) document.readyState === "loading" ? addEventListener("DOMContentLoaded", explain) : explain();
      } else if (event.message) failure ||= event.message;
    },
    true,
  );
  addEventListener("load", () => setTimeout(explain, PATIENCE));

  // A view that is loaded when needed and is not there any more (app.config.ts)
  window.thumderReload = reload;
})();
