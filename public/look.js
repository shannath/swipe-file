// Sets the colours before anything is drawn. Until you choose, light or dark follows the device.
(() => {
  const root = document.documentElement, device = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const mode = localStorage.getItem("mode") || (device.matches ? "dark" : "light"), warm = localStorage.getItem("warm") === "1";
    root.dataset.mode = mode;
    root.toggleAttribute("data-warm", warm);
    document.querySelector("meta[name=theme-color]").content = { light: ["#ffffff", "#fff9f2"], dark: ["#1b1b19", "#1b1610"] }[mode][Number(warm)];
    for (const b of document.querySelectorAll(".look [role=switch]")) b.setAttribute("aria-checked", String(b.dataset.k === "warm" ? warm : mode === "dark"));
  };
  window.look = {
    apply,
    mode: () => (localStorage.setItem("mode", root.dataset.mode === "dark" ? "light" : "dark"), apply()),
    warm: () => (localStorage.setItem("warm", root.hasAttribute("data-warm") ? "0" : "1"), apply()),
  };
  device.addEventListener("change", apply);
  addEventListener("storage", apply);
  apply();
})();
