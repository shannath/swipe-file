import { send, settings } from "./shared.js";

const $ = (id) => document.getElementById(id);
const saved = await settings();
$("site").value = saved.site;
$("key").value = saved.key;

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const site = new URL($("site").value).origin;
  if (!site.startsWith("https://") && !site.startsWith("http://localhost")) return ($("status").textContent = "The address has to start with https://");
  // Ask Chrome for access to your library's address only, not every site.
  if (!(await chrome.permissions.request({ origins: [`${site.replace(/:\d+$/, "")}/*`] }))) return ($("status").textContent = "Chrome needs that permission to save to your library.");
  await chrome.storage.local.set({ site, key: $("key").value.trim() });
  $("status").textContent = "Checking…";
  try {
    const { categories } = await send("/config");
    await chrome.storage.local.set({ categories });
    $("status").textContent = "Connected. Select some words anywhere and press ⌥⇧S.";
  } catch (error) {
    await chrome.storage.local.set(saved);
    $("status").textContent = error.message;
  }
});
