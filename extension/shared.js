// Runs inside the page. Must be self-contained: Chrome copies it over as text.
export function collect() {
  const meta = (...names) => {
    for (const n of names) {
      const v = document.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.content?.trim();
      if (v) return v;
    }
    return "";
  };
  const field = document.activeElement;
  let text = getSelection()?.toString().trim() || "";
  if (!text && field?.tagName === "TEXTAREA") text = field.value.slice(field.selectionStart, field.selectionEnd).trim();

  // For a word or phrase, the sentence around it is what makes it worth remembering.
  let sentence = "";
  if (text && text.split(/\s+/).length < 7) {
    const block = getSelection()?.anchorNode?.parentElement?.closest("p,li,blockquote,h1,h2,h3,h4,td,dd,figcaption,article,section,div")?.innerText || "";
    sentence = block.split(/(?<=[.!?…]["”’)]?)\s+|\n+/).find((s) => s.includes(text))?.trim().slice(0, 1500) || "";
  }

  // Article text goes along only for real articles, so pages behind your login can still be read later.
  const content = [];
  const article = document.querySelectorAll("article").length === 1 ? document.querySelector("article") : null;
  if (!text && article && !/^mail\./.test(location.hostname)) {
    const kind = { H2: "h", H3: "h", LI: "li", BLOCKQUOTE: "q", P: "p" };
    for (const el of article.querySelectorAll("h2,h3,p,li,blockquote")) {
      if (el.parentElement.closest("li,blockquote,nav,aside,footer,form")) continue;
      const s = el.innerText?.trim();
      if (s && content.length < 400) content.push({ t: kind[el.tagName], s });
    }
  }
  const image = meta("og:image", "twitter:image");
  return {
    url: location.href,
    title: meta("og:title") && !text ? meta("og:title") : document.title,
    author: meta("author"),
    text,
    sentence,
    content,
    preview: /^https:/.test(image) ? image : "",
  };
}

export function pageToast(message, bad) {
  document.getElementById("swipe-file-toast")?.remove();
  const el = document.createElement("div");
  el.id = "swipe-file-toast";
  el.textContent = message;
  el.setAttribute("role", "status");
  el.style.cssText = `all:initial;position:fixed;z-index:2147483647;top:20px;right:20px;max-width:340px;padding:13px 18px;border-radius:6px;background:${bad ? "#b3261e" : "#ffe53b"};color:${bad ? "#fff" : "#131412"};font:600 16px/1.35 "Avenir Next",system-ui,sans-serif;box-shadow:0 6px 24px rgb(0 0 0/.3)`;
  document.documentElement.append(el);
  setTimeout(() => el.remove(), bad ? 5000 : 2200);
}

export const settings = () => chrome.storage.local.get({ site: "", key: "" });

export async function send(path, body) {
  const { site, key } = await settings();
  if (!site || !key) throw new Error("Connect the extension to your library first.");
  let res;
  try {
    res = await fetch(`${site}/api${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${key}`, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
      credentials: "omit",
    });
  } catch {
    throw new Error("Couldn't reach your library.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Your library answered ${res.status}.`);
  return data;
}

export const grab = async (tabId) => (await chrome.scripting.executeScript({ target: { tabId }, func: collect }))[0].result;
export const capture = ({ preview, sentence, ...body }) => send("/capture", { from: "Chrome", ...body });
