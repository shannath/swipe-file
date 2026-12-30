import { capture, grab, send, settings } from "./shared.js";

const $ = (id) => document.getElementById(id);
const { key } = await settings();
if (!key) {
  chrome.runtime.openOptionsPage();
  window.close();
}
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
let page;
try {
  page = await grab(tab.id);
} catch {
  page = { url: tab.url, title: tab.title, text: "", content: [] }; // PDFs and Chrome's own pages
}
$("what").textContent = page.text || page.title || page.url;
$("what").classList.add(page.text ? "words" : "page");
$("steal").disabled = $("later").disabled = !/^https?:/.test(page.url || "");
if ($("steal").disabled) $("status").textContent = "Chrome doesn't let extensions save this page.";
$("later").hidden = $("shotRow").hidden = Boolean(page.text);

const { categories: known = [] } = await chrome.storage.local.get("categories");
const fill = (names) => $("category").replaceChildren($("category").options[0], ...names.map((n) => new Option(n, n)));
fill(known);
send("/config").then(({ categories }) => {
  const chosen = $("category").value;
  fill(categories);
  $("category").value = chosen;
  chrome.storage.local.set({ categories });
}, () => {});

let shot = "";
async function snap() {
  const raw = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  const bmp = await createImageBitmap(await (await fetch(raw)).blob());
  const k = Math.min(1, 1600 / bmp.width);
  const c = Object.assign(document.createElement("canvas"), { width: bmp.width * k, height: bmp.height * k });
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}
$("snap").addEventListener("change", async (e) => {
  try {
    shot = e.target.checked ? await snap() : "";
  } catch {
    e.target.checked = false;
    $("status").textContent = "Chrome wouldn't allow a screenshot here.";
  }
  $("shot").hidden = !shot;
  if (shot) $("shot").src = shot;
});

async function go(later) {
  $("steal").disabled = $("later").disabled = true;
  $("status").textContent = "Saving…";
  try {
    const { message } = await capture({ ...page, note: $("note").value, category: $("category").value, star: $("star").checked, later, ...(shot && { image: shot, type: "Page" }) });
    $("status").textContent = message;
    setTimeout(() => window.close(), 900);
  } catch (e) {
    $("status").textContent = e.message;
    $("steal").disabled = $("later").disabled = false;
  }
}
$("form").addEventListener("submit", (e) => (e.preventDefault(), go(false)));
$("later").addEventListener("click", () => go(true));
$("note").addEventListener("keydown", (e) => e.key === "Enter" && e.metaKey && go(false));
