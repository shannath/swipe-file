// Every drawing in the app, on a 24 grid. Solid twins mark the page you're on.
const LINE = {
  today: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8.5 3v4M15.5 3v4"/>',
  steal: '<circle cx="6.5" cy="6.5" r="2.8"/><circle cx="6.5" cy="17.5" r="2.8"/><path d="M8.8 8.2L20 17.5M8.800 15.8L20 6.5"/>',
  lexicon: '<path d="M3.5 18L8 6.5 12.5 18M5 14.2h6"/><circle cx="17" cy="15" r="3"/><path d="M20 12v6"/>',
  library: '<path d="M5 4h3v16H5zM10.5 4h3v16h-3z"/><path d="M15.2 5.2l2.9-.8 3.1 14.8-2.9.8z"/>',
  books: '<path d="M12 6.5C10 5 7 4.5 3.5 4.5V18c3.500 0 6.5.5 8.5 2 2-1.500 5-2 8.500-2V4.500C17 4.500 14 5 12 6.500zM12 6.500V20"/>',
  ideas: '<path d="M9.5 18h5M10.5 21h3M9 15c-1.800-1.200-3-3-3-5.200a6 6 0 0112 0c0 2.200-1.200 4-3 5.200z"/>',
  later: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  site: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17"/>',
  article: '<path d="M7 3.500h7l5 5v10a2 2 0 01-2 2H7a2 2 0 01-2-2v-13a2 2 0 012-2z"/><path d="M9 12.500h6.500M9 16h4.500"/>',
  deck: '<rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M12 16v3.500M8.500 20h7M8.500 12.500v-2M12 12.500V8M15.500 12.500v-3"/>',
  video: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M10.500 9.500v5l4-2.500z"/>',
  post: '<path d="M6 5h12a2.500 2.500 0 012.500 2.500v6A2.500 2.500 0 0118 16h-6l-4.500 3.500V16H6a2.500 2.500 0 01-2.500-2.500v-6A2.500 2.500 0 016 5z"/>',
  line: '<path d="M9.500 7.500C6.800 8.500 5.500 10.500 5.500 13.500V17H10v-4.500H7.500M18.500 7.500c-2.700 1-4 3-4 6V17H19v-4.500h-2.500"/>',
  picture: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="8.500" cy="9.800" r="1.500"/><path d="M4 17l4.500-4 3 2.500 4-4.500 4.800 5"/>',
  setup: '<path d="M4 8h8M17 8h3M4 16h3M12 16h8"/><circle cx="14.500" cy="8" r="2.500"/><circle cx="9.500" cy="16" r="2.500"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.400 1.400M18.400 5.600L17 7M7 17l-1.400 1.400"/>',
  moon: '<path d="M19.500 14.200A8 8 0 019.800 4.500a8 8 0 109.700 9.700z"/>',
  lamp: '<path d="M4.500 20.500h9M9 20.500V18l-3.500-5.500L9.800 7.800"/><path d="M9.500 7.500l3-3L20 7l-8 8z" class="glow"/><path d="M18.500 12.500a3 3 0 01-2.500 2.500"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chev: '<path d="M6 9l6 6 6-6"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  // categories
  pen: '<path d="M4.500 19.500l1-4.500L16 4.500l3.500 3.500L9 18.500z"/>',
  bag: '<rect x="3.5" y="7.500" width="17" height="12" rx="2"/><path d="M9 7.500V5h6v2.500M3.500 13h17"/>',
  coin: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M9.500 10h5M9.500 14h5"/>',
  heart: '<path d="M12 19.500C7 16 4 13 4 9.500A4 4 0 0112 8a4 4 0 018 1.500c0 3.500-3 6.500-8 10z"/>',
  mind: '<path d="M9 20v-3.500H7a1.500 1.500 0 01-1.500-1.500v-2L4 12.500l1.800-3A6.500 6.500 0 1115.500 15.500V20"/>',
  column: '<path d="M4.500 8.500L12 4l7.500 4.500zM6.500 11.500V17M12 11.500V17M17.500 11.500V17M4.500 20h15"/>',
  horn: '<path d="M4.500 10v4h3L17 18.500v-13L7.500 10zM8.500 14.500V19h2.500v-3M20 10.500v3"/>',
  chip: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 7V4M14 7V4M10 20v-3M14 20v-3M7 10H4M7 14H4M20 10h-3M20 14h-3"/>',
  tick: '<rect x="4.500" y="4.500" width="15" height="15" rx="3"/><path d="M8.500 12.200l2.500 2.500 4.500-5"/>',
  pulse: '<path d="M3.500 12.500H8l2-6 4 11 2-5h4.500"/>',
  fork: '<path d="M7 4v5.500M10 4v5.500M7 9.500h3M8.500 9.500V20M16.500 4c-1.700 1.200-2.500 3.500-2.500 6.500 0 1.500 1 2.500 2.500 2.500zM16.500 13v7"/>',
  steps: '<path d="M4 19.500h4v-4h4v-4h4v-4h4"/>',
  talk: '<path d="M6 6h12a2 2 0 012 2v6a2 2 0 01-2 2h-5.500L9 19v-3H6a2 2 0 01-2-2V8a2 2 0 012-2z"/>',
  home: '<path d="M4.500 11L12 4.500 19.500 11M6.500 9.500v10h11v-10M10 19.500v-5h4v5"/>',
  play: '<path d="M8 5.500v13l10.500-6.500z"/>',
  ball: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c3 2.500 3 13.500 0 16M12 4c-3 2.500-3 13.500 0 16"/>',
  note: '<path d="M9 17.500V6l10-2v11.500"/><circle cx="6.500" cy="17.500" r="2.500"/><circle cx="16.500" cy="15.500" r="2.500"/>',
  tag: '<path d="M4.500 4.500h7l8 8-7 7-8-8z"/><path d="M8.500 8.500v.01"/>',
};
const SOLID = {
  today: '<path d="M8.500 3v4M15.500 3v4"/><path d="M6.500 5h11A2.500 2.500 0 0120 7.500V9H4V7.500A2.500 2.500 0 016.500 5zM4 11.500h16v6a2.500 2.500 0 01-2.500 2.500h-11A2.500 2.500 0 014 17.500z" fill="currentColor"/>',
  steal: '<g fill="currentColor"><circle cx="6.5" cy="6.5" r="3.2"/><circle cx="6.5" cy="17.5" r="3.2"/></g><path d="M8.800 8.200L20 17.500M8.800 15.800L20 6.500" stroke-width="2.6"/>',
  lexicon: '<path d="M3.500 18L8 6.500 12.500 18M5 14.200h6" stroke-width="2.6"/><circle cx="17" cy="15" r="3" fill="currentColor"/><path d="M20 12v6" stroke-width="2.6"/>',
  library: '<g fill="currentColor"><path d="M5 4h3v16H5zM10.500 4h3v16h-3z"/><path d="M15.200 5.200l2.900-.8 3.100 14.800-2.900.8z"/></g>',
  books: '<path d="M12 6.500C10 5 7 4.500 3.500 4.500V18c3.500 0 6.500.5 8.500 2 2-1.500 5-2 8.500-2V4.500C17 4.500 14 5 12 6.500z" fill="currentColor"/><path d="M12 7.500V19" class="spine"/>',
  ideas: '<path d="M9.500 18h5M10.500 21h3"/><path d="M9 15c-1.800-1.200-3-3-3-5.200a6 6 0 0112 0c0 2.200-1.200 4-3 5.200z" fill="currentColor"/>',
  later: '<circle cx="12" cy="12" r="8.500" fill="currentColor"/><path d="M12 7.500V12l3 2" class="spine"/>',
  setup: '<path d="M4 8h8M17 8h3M4 16h3M12 16h8" stroke-width="2.2"/><g fill="currentColor"><circle cx="14.500" cy="8" r="2.800"/><circle cx="9.500" cy="16" r="2.800"/></g>',
};
/** Category: [colour, drawing]. The colours are classes in app.css. */
const CATEGORY = {
  Writing: ["blue", "pen"], "Web design": ["orange", "site"], Business: ["gold", "bag"], Money: ["green", "coin"], Life: ["purple", "heart"],
  Presentations: ["teal", "deck"], Psychology: ["pink", "mind"], Philosophy: ["slate", "column"], Marketing: ["red", "horn"], Technology: ["slate", "chip"],
  Productivity: ["teal", "tick"], Health: ["green", "pulse"], Food: ["orange", "fork"], Career: ["gold", "steps"], Communication: ["blue", "talk"],
  "Home & travel": ["teal", "home"], Entertainment: ["pink", "play"], Sport: ["red", "ball"], Music: ["purple", "note"],
};
export const look = (category) => CATEGORY[category] || ["slate", "tag"];

/** Only ever called with the drawings above, never with saved text. */
const draw = (body, size, box = "0 0 24 24", width = 1.6) => {
  const t = document.createElement("template");
  t.innerHTML = `<svg aria-hidden="true" width="${size}" viewBox="${box}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  return t.content.firstChild;
};
export const icon = (name, size = 20) => draw(LINE[name], size);
export const solid = (name, size = 20) => draw(SOLID[name] || LINE[name], size);
export const badge = (category) => {
  const [colour, name] = look(category);
  const el = document.createElement("span");
  el.className = `badge ${colour}`;
  el.append(draw(LINE[name], 15, "0 0 24 24", 1.9));
  return el;
};
export const desk = () => {
  const el = draw('<path d="M12 172c70-3 190-3 276 0"/><path d="M46 150l128-12 6 24-130 9z" class="d-paper"/><path d="M52 128l122-4 4 22-126 7z" class="d-yellow"/><path d="M60 62l104-16 14 76-108 14z" class="d-paper"/><path d="M78 78l66-10M81 94l74-11M84 110l46-7"/><path d="M140 47l3 26 10-7 11 4-4-26" class="d-orange"/><path d="M206 104h46l-5 64h-36z" class="d-blue"/><path d="M251 116c20-4 24 30-3 33"/><path d="M218 104l-10-60 11-4 14 64M208 44l3-18 8 14" class="d-paper"/><path d="M236 104l8-44 10 2-7 42" class="d-green"/><path d="M250 46c6-8-4-12 2-20"/>', 250, "0 0 300 190", 2.6);
  el.classList.add("desk");
  return el;
};
