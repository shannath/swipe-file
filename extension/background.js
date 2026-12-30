import { capture, grab, pageToast, settings } from "./shared.js";

const MENUS = [
  ["highlight", "Save these words", ["selection"]],
  ["word", "Add “%s” to your lexicon", ["selection"]],
  ["page", "Save this page", ["page"]],
  ["later", "Read this page later", ["page"]],
  ["link", "Save this link", ["link"]],
  ["link-later", "Read this link later", ["link"]],
  ["image", "Save this picture", ["image"]],
];
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.contextMenus.removeAll();
  for (const [id, title, contexts] of MENUS) chrome.contextMenus.create({ id, title, contexts });
  if (reason === "install" && !(await settings()).key) chrome.runtime.openOptionsPage();
});

/** The word, with the sentence it was in, sent to the lexicon. */
const asWord = ({ url, author, text, sentence }, picked) => ({ word: picked || text, text: sentence, url, author });

async function toast(tabId, message, bad) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: pageToast, args: [message, Boolean(bad)] });
  } catch {
    // Chrome's own pages don't allow this, so fall back to the icon.
    chrome.action.setBadgeText({ text: bad ? "!" : "✓" });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 2500);
  }
}
async function steal(tab, build) {
  try {
    const { message } = await capture(await build());
    await toast(tab.id, message);
  } catch (e) {
    await toast(tab.id, e.message, true);
    if (/first\.$/.test(e.message)) chrome.runtime.openOptionsPage();
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => steal(tab, async () => {
  switch (info.menuItemId) {
    case "link": return { url: info.linkUrl };
    case "link-later": return { url: info.linkUrl, later: true };
    case "image": return { image: info.srcUrl, url: tab.url, title: tab.title };
    case "word": return asWord({ url: tab.url, ...(await grab(tab.id).catch(() => null)) }, info.selectionText);
    case "highlight": {
      // Read it from the page to keep line breaks; frames and PDFs only offer Chrome's flattened copy.
      const page = await grab(tab.id).catch(() => null);
      return { url: tab.url, title: tab.title, ...page, text: page?.text || info.selectionText, content: [] };
    }
    default: return { ...(await grab(tab.id)), text: "", later: info.menuItemId === "later" };
  }
}));
chrome.commands.onCommand.addListener((command, tab) => steal(tab, async () => {
  const page = await grab(tab.id);
  if (command !== "add-word") return page;
  if (!page.text) throw new Error("Select a word or phrase, then try again.");
  return asWord(page);
}));
