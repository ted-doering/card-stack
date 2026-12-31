import * as config from "./firebase-config.js?v=12";

const firebaseConfig = config.firebaseConfig;
const giphyApiKey = config.giphyApiKey || "";

const SDK = "https://www.gstatic.com/firebasejs/11.0.2/";
const $ = (s) => document.querySelector(s);

const state = { decks: [], cards: [], stacks: [], view: "all", mode: "cards", stackView: null, loaded: false };
try { if (localStorage.getItem("cardstack-mode") === "stacks") state.mode = "stacks"; } catch {}
let store = null;
let unsubscribe = null;
let editing = null;      // id of the card in the editor, or null for a new card
let editingDeck = null;  // id of the pile/stack in the name editor, or null for a new one
let editingKind = "pile"; // "pile" or "stack"
let dragging = false;
let flip = null;         // { ids, i, flipped, view, stackId, label } while flip-through mode is open

/* ---------------- small helpers ---------------- */

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k);
  return n;
}

const newId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
    .replace(/-/g, "").slice(0, 20);

const deckById = (id) => (id ? state.decks.find((d) => d.id === id) : undefined);
const sortedDecks = () => [...state.decks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const stackById = (id) => (id ? state.stacks.find((s) => s.id === id) : undefined);
const sortedStacks = () => [...state.stacks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const isSnoozed = (c) => !c.done && c.snoozeUntil > Date.now();
const isActive = (c) => !c.done && !isSnoozed(c);
const isLater = (c) => isSnoozed(c);
const fmtWhen = (ts) => new Intl.DateTimeFormat(undefined,
  { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ts);
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);
const findCard = (id) => state.cards.find((c) => c.id === id);
const withoutId = ({ id, ...rest }) => rest;

function orderBounds() {
  const os = state.cards.filter(isActive).map((c) => c.order ?? 0);
  return os.length ? { min: Math.min(...os), max: Math.max(...os) } : { min: 0, max: 0 };
}

function stackCards(stackId) {
  return state.cards.filter((c) => isActive(c) && c.stackId === stackId)
    .sort((a, b) => (a.stackOrder ?? 0) - (b.stackOrder ?? 0));
}

function nextStackOrder(stackId) {
  const os = state.cards.filter((c) => isActive(c) && c.stackId === stackId).map((c) => c.stackOrder ?? 0);
  return os.length ? Math.max(...os) + 1 : 0;
}

function cardsFor(view) {
  if (view === "later") {
    return state.cards.filter(isLater).sort((a, b) => a.snoozeUntil - b.snoozeUntil);
  }
  if (view === "done") {
    return state.cards.filter((c) => c.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  }
  let list = state.cards.filter(isActive);
  if (view === "unsorted") list = list.filter((c) => !deckById(c.deckId));
  else if (view !== "all") list = list.filter((c) => c.deckId === view);
  return list.sort(byOrder);
}

function viewName(v) {
  if (v === "all") return "All cards";
  if (v === "done") return "Done pile";
  if (v === "later") return "Saved for later";
  if (v === "unsorted") return "Unsorted";
  return deckById(v)?.name ?? "Pile";
}

function safe(promise) {
  Promise.resolve(promise).catch((e) => {
    console.error(e);
    banner(`Couldn't save that change: ${e.message}`, true);
  });
}

function banner(msg, isError = false) {
  const b = $("#banner");
  b.textContent = msg;
  b.classList.toggle("error", isError);
  b.hidden = !msg;
}

let toastTimer;
function toast(msg, undo) {
  const t = $("#toast");
  t.replaceChildren(el("span", {}, msg));
  if (undo) t.append(el("button", { class: "toast-undo", onclick: () => { undo(); t.hidden = true; } }, "Undo"));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

/* ---------------- storage: demo (this browser only) ---------------- */

function makeLocalStore() {
  const KEY = "cardstack-demo-v1";
  let data = null;
  try { data = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!data || !data.decks || !data.cards) data = seedDemo();
  data.stacks ||= {};
  let listener = () => {};
  const snapshot = () => ({
    decks: Object.entries(data.decks).map(([id, d]) => ({ id, ...d })),
    cards: Object.entries(data.cards).map(([id, c]) => ({ id, ...c })),
    stacks: Object.entries(data.stacks).map(([id, s]) => ({ id, ...s })),
  });
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
    listener(snapshot());
  };
  const patch = (bucket, id, p) => { if (data[bucket][id]) { Object.assign(data[bucket][id], p); save(); } };
  return {
    mode: "demo",
    subscribe(fn) { listener = fn; fn(snapshot()); return () => (listener = () => {}); },
    setDeck: async (id, d) => { data.decks[id] = { ...d }; save(); },
    updateDeck: async (id, p) => patch("decks", id, p),
    deleteDeck: async (id) => { delete data.decks[id]; save(); },
    setCard: async (id, c) => { data.cards[id] = { ...c }; save(); },
    updateCard: async (id, p) => patch("cards", id, p),
    deleteCard: async (id) => { delete data.cards[id]; save(); },
    setStack: async (id, s) => { data.stacks[id] = { ...s }; save(); },
    updateStack: async (id, p) => patch("stacks", id, p),
    deleteStack: async (id) => { delete data.stacks[id]; save(); },
  };
}

function seedDemo() {
  const now = Date.now();
  const home = newId(), work = newId();
  const card = (title, notes, deckId, order) => ({ title, notes, deckId, order, done: false, doneAt: null, createdAt: now });
  return {
    decks: { [home]: { name: "Home", order: 1, createdAt: now }, [work]: { name: "Work", order: 2, createdAt: now } },
    cards: {
      [newId()]: card("Tap me to edit", "Every card has a front (the task) and notes.\nChange the pile at the bottom of the editor.", home, 1),
      [newId()]: card("Try Flip through", "Opens the stack one card at a time.\nTap a card to see its notes.\n✓ Done tosses it on the Done pile.\nLater sends it to the back.", home, 2),
      [newId()]: card("Make a new pile", "Use + Pile in the tabs to sort cards into groups.", work, 3),
    },
  };
}

/* ---------------- storage: Firebase (synced, per signed-in user) ---------------- */

function makeFirebaseStore(db, fs, uid) {
  const decks = fs.collection(db, "users", uid, "decks");
  const cards = fs.collection(db, "users", uid, "cards");
  const stacks = fs.collection(db, "users", uid, "stacks");
  const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return {
    mode: "cloud",
    subscribe(fn, onError) {
      let d = null, c = null, k = null;
      const emit = () => d && c && k && fn({ decks: d, cards: c, stacks: k });
      const u1 = fs.onSnapshot(decks, (s) => { d = rows(s); emit(); }, onError);
      const u2 = fs.onSnapshot(cards, (s) => { c = rows(s); emit(); }, onError);
      const u3 = fs.onSnapshot(stacks, (s) => { k = rows(s); emit(); }, onError);
      return () => { u1(); u2(); u3(); };
    },
    setDeck: (id, data) => fs.setDoc(fs.doc(decks, id), data),
    updateDeck: (id, p) => fs.updateDoc(fs.doc(decks, id), p),
    deleteDeck: (id) => fs.deleteDoc(fs.doc(decks, id)),
    setCard: (id, data) => fs.setDoc(fs.doc(cards, id), data),
    updateCard: (id, p) => fs.updateDoc(fs.doc(cards, id), p),
    deleteCard: (id) => fs.deleteDoc(fs.doc(cards, id)),
    setStack: (id, data) => fs.setDoc(fs.doc(stacks, id), data),
    updateStack: (id, p) => fs.updateDoc(fs.doc(stacks, id), p),
    deleteStack: (id) => fs.deleteDoc(fs.doc(stacks, id)),
  };
}

/* ---------------- rendering ---------------- */

function render() {
  $("#modeCards").classList.toggle("on", state.mode === "cards");
  $("#modeStacks").classList.toggle("on", state.mode === "stacks");
  $("#modeCards").setAttribute("aria-selected", state.mode === "cards");
  $("#modeStacks").setAttribute("aria-selected", state.mode === "stacks");
  $("#cardsView").hidden = state.mode !== "cards";
  $("#stacksView").hidden = state.mode !== "stacks";
  if (state.mode === "cards") { renderTabs(); renderGrid(); }
  else renderStacks();
  if (flip) renderFlip();
}

function setMode(m) {
  state.mode = m;
  try { localStorage.setItem("cardstack-mode", m); } catch {}
  render();
}

/* ---------------- stacks view ---------------- */

function renderStacks() {
  const stacks = sortedStacks();
  if (!stackById(state.stackView)) state.stackView = stacks[0]?.id ?? null;
  const sid = state.stackView;
  const tabs = stacks.map((s) =>
    el("button", { class: `tab ${s.id === sid ? "on" : ""}`, onclick: () => { state.stackView = s.id; render(); } },
      s.name, el("span", { class: "count" }, String(stackCards(s.id).length))));
  tabs.push(el("button", { class: "tab add", onclick: () => openDeck(null, "stack") }, "+ Stack"));
  $("#stackTabs").replaceChildren(...tabs);

  const stack = stackById(sid);
  const list = stack ? stackCards(sid) : [];
  $("#stackToolbar").hidden = !stack;
  $("#addToStackBtn").hidden = !stack;
  $("#stackHint").hidden = list.length < 2;
  $("#stackTitle").textContent = stack?.name ?? "";
  $("#startBtn").disabled = !list.length;
  $("#startBtn").textContent = list.length ? `▶ Start working (${list.length})` : "▶ Start working";

  const empty = $("#stackEmpty");
  empty.hidden = list.length > 0;
  empty.textContent = !state.loaded ? "Loading your stacks…"
    : !stack ? "Make a stack for a stretch of work, like Today or Saturday chores. Then fill it with cards and put them in order."
    : "This stack is empty. Add cards to it, then drag them into the order you want to work.";

  if (dragging) return;
  const focusId = document.activeElement?.closest?.(".srow")?.dataset.id;
  $("#stackList").replaceChildren(...list.map((c, i) => stackRow(c, i, list)));
  if (focusId) document.querySelector(`.srow[data-id="${CSS.escape(focusId)}"] .handle`)?.focus();
}

function stackRow(c, i, list) {
  const pile = deckById(c.deckId)?.name;
  const li = el("li", { class: "srow", "data-id": c.id },
    el("button", {
      class: "handle", "aria-label": `Move ${c.title}. Drag, or use the arrow keys`,
      onpointerdown: (e) => startDrag(e, li),
      onkeydown: (e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const j = i + (e.key === "ArrowUp" ? -1 : 1);
        if (j < 0 || j >= list.length) return;
        const ids = list.map((x) => x.id);
        [ids[i], ids[j]] = [ids[j], ids[i]];
        saveStackOrder(ids);
      },
    }, "⠿"),
    el("span", { class: "snum" }, String(i + 1)),
    el("div", { class: "sbody", onclick: () => openEditor(c.id) },
      el("div", { class: "stitle" }, c.title || "Untitled"),
      pile ? el("span", { class: "pile-tag" }, pile) : null),
    el("button", { class: "mini-btn check srow-btn", title: "Mark done", "aria-label": "Mark done",
      onclick: () => complete(c) }, "✓"),
    el("button", { class: "sremove", title: "Take out of this stack", "aria-label": "Take out of this stack",
      onclick: () => {
        safe(store.updateCard(c.id, { stackId: null }));
        toast("Taken out of the stack", () => safe(store.updateCard(c.id, { stackId: c.stackId, stackOrder: c.stackOrder })));
      } }, "×"));
  return li;
}

function saveStackOrder(ids) {
  ids.forEach((id, i) => {
    const c = findCard(id);
    if (c && c.stackOrder !== i) {
      c.stackOrder = i; // show the new order right away
      safe(store.updateCard(id, { stackOrder: i }));
    }
  });
  render();
}

function startDrag(e, li) {
  if (e.button > 0) return;
  e.preventDefault();
  const handle = e.currentTarget;
  const list = $("#stackList");
  const rect = li.getBoundingClientRect();
  const offset = e.clientY - rect.top;
  const ph = el("li", { class: "placeholder" });
  ph.style.height = rect.height + "px";
  list.insertBefore(ph, li.nextSibling);
  Object.assign(li.style, { position: "fixed", left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", zIndex: 40 });
  li.classList.add("dragging");
  dragging = true;
  try { handle.setPointerCapture(e.pointerId); } catch {}

  const move = (ev) => {
    li.style.top = ev.clientY - offset + "px";
    let before = null;
    for (const n of list.children) {
      if (n === li || n === ph) continue;
      const r = n.getBoundingClientRect();
      if (ev.clientY < r.top + r.height / 2) { before = n; break; }
    }
    if (before) list.insertBefore(ph, before); else list.append(ph);
    if (ev.clientY < 90) scrollBy(0, -10);
    else if (ev.clientY > innerHeight - 90) scrollBy(0, 10);
  };
  const end = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
    list.insertBefore(li, ph);
    ph.remove();
    li.removeAttribute("style");
    li.classList.remove("dragging");
    dragging = false;
    saveStackOrder([...list.querySelectorAll(".srow")].map((n) => n.dataset.id));
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

function openPicker() {
  const sid = state.stackView;
  const stack = stackById(sid);
  if (!stack) return;
  $("#pickerTitle").textContent = `Add cards to ${stack.name}`;
  const cards = state.cards.filter((c) => isActive(c) && c.stackId !== sid);
  const groups = [...sortedDecks().map((d) => [d.name, cards.filter((c) => c.deckId === d.id)]),
    ["Unsorted", cards.filter((c) => !deckById(c.deckId))]].filter(([, cs]) => cs.length);
  const box = $("#pickerList");
  if (!groups.length) {
    box.replaceChildren(el("p", { class: "muted" }, "Every card is already in this stack. Make new cards with +."));
  } else {
    box.replaceChildren(...groups.map(([name, cs]) => el("fieldset", { class: "pgroup" },
      el("legend", {}, name),
      ...cs.sort(byOrder).map((c) => el("label", { class: "pitem" },
        el("input", { type: "checkbox", value: c.id }),
        el("span", { class: "ptitle" }, c.title),
        stackById(c.stackId) ? el("span", { class: "pin" }, `in ${stackById(c.stackId).name}`) : null)))));
  }
  updatePickerCount();
  $("#picker").showModal();
}

function updatePickerCount() {
  const n = $("#pickerList").querySelectorAll("input:checked").length;
  $("#pickerAdd").disabled = !n;
  $("#pickerAdd").textContent = n ? `Add ${n}` : "Add";
}

function renderTabs() {
  const active = state.cards.filter(isActive);
  const tab = (id, label, n, extra = "") =>
    el("button", { class: `tab ${state.view === id ? "on" : ""} ${extra}`, onclick: () => setView(id) },
      label, n != null ? el("span", { class: "count" }, String(n)) : null);

  const tabs = [tab("all", "All", active.length)];
  for (const d of sortedDecks()) tabs.push(tab(d.id, d.name, active.filter((c) => c.deckId === d.id).length));
  const unsorted = active.filter((c) => !deckById(c.deckId)).length;
  if ((unsorted && state.decks.length) || state.view === "unsorted") tabs.push(tab("unsorted", "Unsorted", unsorted));
  tabs.push(el("button", { class: "tab add", onclick: () => openDeck(null, "pile") }, "+ Pile"));
  const later = state.cards.filter(isLater).length;
  if (later || state.view === "later") tabs.push(tab("later", "⏰ Later", later, "later-tab"));
  tabs.push(tab("done", "Done", state.cards.filter((c) => c.done).length, "done-tab"));
  $("#tabs").replaceChildren(...tabs);
}

function renderGrid() {
  const v = state.view;
  const list = cardsFor(v);
  const isDone = v === "done";
  const isLaterView = v === "later";
  $("#viewTitle").textContent = viewName(v);
  $("#deckEditBtn").hidden = !deckById(v);
  $("#flipBtn").hidden = isDone || isLaterView || !list.length;
  $("#flipBtn").textContent = `Flip through (${list.length})`;
  $("#grid").replaceChildren(...list.map((c) => miniCard(c, isDone)));
  const empty = $("#empty");
  empty.hidden = list.length > 0;
  empty.textContent = !state.loaded ? "Loading your cards…"
    : isDone ? "Nothing finished yet. Cards you complete land here."
    : isLaterView ? "Nothing saved for later. Open a card and pick a time under ⏰ Save for later."
    : "No cards here yet. Tap + to write one.";
}

function miniCard(c, isDone) {
  const laterCard = isLater(c);
  const pile = (state.view === "all" || isDone || laterCard) ? deckById(c.deckId)?.name : null;
  const justBack = !c.done && !laterCard && c.backAt && Date.now() - c.backAt < 24 * 3600e3;
  let btn;
  if (isDone) {
    btn = el("button", { class: "mini-btn", title: "Put back in the stack", "aria-label": "Put back in the stack",
      onclick: (e) => { e.stopPropagation(); restore(c); } }, "↺");
  } else if (laterCard) {
    btn = el("button", { class: "mini-btn", title: "Bring back now", "aria-label": "Bring back now",
      onclick: (e) => { e.stopPropagation(); bringBack(c); } }, "↩");
  } else {
    btn = el("button", { class: "mini-btn check", title: "Mark done", "aria-label": "Mark done",
      onclick: (e) => { e.stopPropagation(); complete(c); } }, "✓");
  }
  return el("article", {
      class: `card mini ${isDone ? "is-done" : ""} ${laterCard ? "is-later" : ""}`,
      tabindex: "0",
      onclick: () => openEditor(c.id),
      onkeydown: (e) => { if (e.key === "Enter") openEditor(c.id); },
    },
    el("div", { class: "card-head" }, el("span", { class: "mini-title" }, c.title || "Untitled")),
    laterCard ? el("div", { class: "when-tag" }, `${c.repeat?.freq ? "🔁 Next" : "⏰ Back"} ${fmtWhen(c.snoozeUntil)}`) : null,
    justBack ? el("div", { class: "when-tag back" }, c.repeat?.freq ? "🔁 Back again" : "⏰ Back from later") : null,
    c.repeat?.freq && !c.done && !laterCard ? el("div", { class: "when-tag rep" }, `🔁 ${describeRepeat(c.repeat, true)}`) : null,
    c.notes ? el("p", { class: "snippet" }, c.notes) : null,
    pile ? el("span", { class: "pile-tag" }, pile) : null,
    btn
  );
}

function setView(v) {
  state.view = v;
  render();
}

/* ---------------- celebrations ---------------- */

const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function thumbsUp() {
  const t = el("div", { class: "thumbs", "aria-hidden": "true" }, "👍");
  document.body.append(t);
  setTimeout(() => t.remove(), 1000);
}

const CHEERS = ["Look at you go!", "Pile crushed.", "That's how it's done.", "Dad would be proud.", "Nothing left but the high fives.", "Take a victory lap."];
const GIF_TAGS = ["party", "celebrate", "happy dance", "confetti", "you did it", "high five", "victory dance"];

async function randomGif() {
  if (!giphyApiKey) return null;
  try {
    const url = `https://api.giphy.com/v1/gifs/random?api_key=${encodeURIComponent(giphyApiKey)}&tag=${encodeURIComponent(pick(GIF_TAGS))}&rating=g`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const img = (await res.json())?.data?.images;
    return img?.downsized_medium?.url || img?.fixed_height?.url || img?.original?.url || null;
  } catch {
    return null;
  }
}

function closeParty() {
  document.querySelector(".party")?.remove();
}

async function party(title) {
  closeParty();
  const media = el("div", { class: "party-media" }, el("div", { class: "party-emoji" }, "🎉"));
  const box = el("div", { class: "party", role: "dialog", "aria-label": title, onclick: closeParty },
    el("canvas", { class: "confetti", "aria-hidden": "true" }),
    el("div", { class: "card party-card" },
      el("div", { class: "card-head" }, title),
      media,
      el("p", { class: "party-sub" }, pick(CHEERS)),
      el("button", { class: "btn primary" }, "Keep going")));
  document.body.append(box);
  if (!reduceMotion()) confetti(box.querySelector("canvas"));
  const gif = await randomGif();
  if (gif && box.isConnected) {
    const img = el("img", { src: gif, alt: "Party GIF" });
    img.onload = () => media.replaceChildren(img);
  }
}

function confetti(canvas) {
  const ctx = canvas.getContext("2d");
  const dpr = devicePixelRatio || 1;
  const W = innerWidth, H = innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.scale(dpr, dpr);
  const colors = ["#e07b7b", "#2f5d8a", "#2e8b57", "#f2c14e", "#9fb3cc", "#ff8fb1", "#ffffff"];
  const burst = (x, dir) => Array.from({ length: 110 }, () => ({
    x, y: H * 0.75,
    vx: dir * (Math.random() * 9 + 3) + (Math.random() - 0.5) * 4,
    vy: -(Math.random() * 15 + 10),
    w: 6 + Math.random() * 6, h: 9 + Math.random() * 8,
    r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.35,
    c: pick(colors),
  }));
  const ps = [...burst(W * 0.1, 1), ...burst(W * 0.9, -1)];
  const frame = () => {
    if (!canvas.isConnected) return;
    ctx.clearRect(0, 0, W, H);
    let alive = 0;
    for (const p of ps) {
      p.vy += 0.32; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      if (p.y > H + 30) continue;
      alive++;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.cos(p.r * 2));
      ctx.restore();
    }
    if (alive) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/* ---------------- card actions ---------------- */

function complete(c, onUndo) {
  // Only cards still waiting to be done count; hidden (saved-for-later or repeating) cards do not.
  const others = state.cards.filter((x) => isActive(x) && x.id !== c.id);
  const pile = deckById(c.deckId);
  const stack = stackById(c.stackId);
  const next = nextOccurrence(c.repeat);
  const logId = newId();
  if (next) {
    // Repeating card: log a copy on the Done pile, then hide this one until its next time.
    safe(store.setCard(logId, {
      title: c.title, notes: c.notes || "", deckId: c.deckId || null, stackId: null,
      order: c.order ?? 0, done: true, doneAt: Date.now(), createdAt: Date.now(), repeatOf: c.id,
    }));
    safe(store.updateCard(c.id, { snoozeUntil: next, backAt: null }));
  } else {
    safe(store.updateCard(c.id, { done: true, doneAt: Date.now() }));
  }
  thumbsUp();
  if (!others.length) setTimeout(() => party("Everything's done!"), 700);
  else if (stack && !others.some((x) => x.stackId === stack.id)) setTimeout(() => party(`${stack.name} stack finished!`), 700);
  else if (pile && !others.some((x) => x.deckId === pile.id)) setTimeout(() => party(`${pile.name} pile cleared!`), 700);
  toast(next ? `🔁 Done! Back ${fmtWhen(next)}` : `Done: ${c.title}`, () => {
    if (next) {
      safe(store.updateCard(c.id, { snoozeUntil: c.snoozeUntil ?? null }));
      safe(store.deleteCard(logId));
    } else {
      safe(store.updateCard(c.id, { done: false, doneAt: null }));
    }
    onUndo?.();
  });
}

function bringBack(c) {
  safe(store.updateCard(c.id, { snoozeUntil: null, backAt: Date.now(), order: orderBounds().min - 1 }));
  toast("Back on top of the pile");
}

let wakeTimer, waking = false;
function scheduleWake() {
  if (!store || waking) return;
  clearTimeout(wakeTimer);
  const now = Date.now();
  const due = state.cards.filter((c) => !c.done && c.snoozeUntil && c.snoozeUntil <= now);
  if (due.length) {
    waking = true;
    let top = orderBounds().min;
    for (const c of due) safe(store.updateCard(c.id, { snoozeUntil: null, backAt: now, order: --top }));
    waking = false;
    toast(due.length === 1 ? `⏰ "${due[0].title}" is back` : `⏰ ${due.length} cards are back`);
  }
  const upcoming = state.cards.filter((c) => !c.done && c.snoozeUntil > now).map((c) => c.snoozeUntil);
  if (upcoming.length) {
    const wait = Math.min(...upcoming) - now + 500;
    wakeTimer = setTimeout(() => { render(); scheduleWake(); }, Math.min(wait, 2 ** 31 - 1));
  }
}

/* ---------------- repeating cards ---------------- */

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const daysInMonth = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
const ordinal = (n) => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
function fmtTime(t = "08:00") {
  const [h, m] = t.split(":").map(Number);
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(2000, 0, 1, h, m));
}

// The next time a repeating card should come back, always on a later day than today.
function nextOccurrence(rep, from = new Date()) {
  if (!rep?.freq) return null;
  const [h, m] = (rep.time || "08:00").split(":").map(Number);
  const d = new Date(from);
  d.setDate(d.getDate() + 1);
  d.setHours(h, m, 0, 0);
  for (let i = 0; i < 400; i++) {
    const dow = d.getDay();
    const ok = rep.freq === "daily" ? true
      : rep.freq === "weekdays" ? dow >= 1 && dow <= 5
      : rep.freq === "weekly" ? (rep.days || []).includes(dow)
      : rep.freq === "monthly" ? d.getDate() === Math.min(rep.dom || 1, daysInMonth(d))
      : false;
    if (ok) return d.getTime();
    d.setDate(d.getDate() + 1);
  }
  return null;
}

function describeRepeat(rep, short = false) {
  if (!rep?.freq) return "";
  const t = fmtTime(rep.time);
  const days = [...(rep.days || [])].sort((x, y) => x - y).map((d) => DOW[d]).join(", ");
  if (short) {
    return rep.freq === "daily" ? `Daily · ${t}` : rep.freq === "weekdays" ? `Weekdays · ${t}`
      : rep.freq === "weekly" ? `${days} · ${t}` : `Monthly ${ordinal(rep.dom || 1)} · ${t}`;
  }
  return rep.freq === "daily" ? `Repeats every day at ${t}`
    : rep.freq === "weekdays" ? `Repeats Monday to Friday at ${t}`
    : rep.freq === "weekly" ? `Repeats every ${days} at ${t}`
    : `Repeats monthly on the ${ordinal(rep.dom || 1)} at ${t}`;
}

let repeatDays = [];
function readRepeat() {
  const freq = $("#fRepeat").value;
  if (!freq) return null;
  const r = { freq, time: $("#fRepeatTime").value || "08:00" };
  if (freq === "weekly") r.days = [...repeatDays].sort((x, y) => x - y);
  if (freq === "monthly") r.dom = Math.min(31, Math.max(1, parseInt($("#fRepeatDom").value, 10) || 1));
  return r;
}

function renderRepeat() {
  const freq = $("#fRepeat").value;
  $("#fRepeatTime").hidden = !freq;
  $("#repeatDays").hidden = freq !== "weekly";
  $("#repeatDomWrap").hidden = freq !== "monthly";
  for (const b of $("#repeatDays").children) b.classList.toggle("on", repeatDays.includes(+b.dataset.d));
  const r = readRepeat();
  $("#repeatSummary").textContent = r && !(r.freq === "weekly" && !r.days.length) ? describeRepeat(r, true) : "Off";
  const status = $("#repeatStatus");
  status.classList.remove("warn");
  if (!r) status.textContent = "Finish it and it comes back by itself on the schedule you pick.";
  else if (r.freq === "weekly" && !r.days.length) { status.textContent = "Pick at least one day."; status.classList.add("warn"); }
  else status.textContent = `${describeRepeat(r)}. When you finish it, it comes back ${fmtWhen(nextOccurrence(r))}.`;
}

/* ---------------- save for later: picking a time ---------------- */

const pad = (n) => String(n).padStart(2, "0");
const toInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function quickTimes() {
  const now = new Date();
  const at = (days, h) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d; };
  const out = [];
  if (now.getHours() < 17) out.push(["Tonight 6 PM", at(0, 18)]);
  out.push(["Tomorrow 8 AM", at(1, 8)]);
  const toSat = (6 - now.getDay() + 7) % 7 || 7;
  out.push(["Saturday 9 AM", at(toSat, 9)]);
  const toMon = (1 - now.getDay() + 7) % 7 || 7;
  out.push(["Monday 8 AM", at(toMon, 8)]);
  out.push(["In a week", at(7, 8)]);
  return out;
}

function renderSnooze() {
  const input = $("#fSnooze");
  const when = input.value ? new Date(input.value).getTime() : null;
  const future = when && when > Date.now();
  $("#snoozeStatus").textContent = !input.value ? "Pick a time and it'll hide until then."
    : future ? `Comes back ${fmtWhen(when)}` : "That time has already passed.";
  $("#snoozeStatus").classList.toggle("warn", Boolean(input.value && !future));
  $("#snoozeClear").hidden = !input.value;
  $("#fSave").textContent = future ? "Save for later" : "Save";
  $("#snoozeSummary").textContent = future ? fmtWhen(when) : "Off";
  for (const b of $("#snoozeChips").children) b.classList.toggle("on", b.dataset.v === input.value);
}

function restore(c) {
  safe(store.updateCard(c.id, { done: false, doneAt: null, order: orderBounds().max + 1, stackOrder: nextStackOrder(c.stackId) }));
  toast("Back in the stack");
}

function openEditor(id, opts = {}) {
  editing = id;
  const c = id ? findCard(id) : null;
  $("#fTitle").value = c?.title ?? "";
  $("#fNotes").value = c?.notes ?? "";
  const sel = $("#fDeck");
  sel.replaceChildren(
    el("option", { value: "" }, "Unsorted"),
    ...sortedDecks().map((d) => el("option", { value: d.id }, d.name))
  );
  const fallback = flip ? flip.view : state.mode === "cards" ? state.view : null;
  sel.value = c ? (deckById(c.deckId) ? c.deckId : "") : (deckById(fallback) ? fallback : "");
  const ss = $("#fStack");
  ss.replaceChildren(
    el("option", { value: "" }, "None"),
    ...sortedStacks().map((s) => el("option", { value: s.id }, s.name))
  );
  const stackFallback = flip ? flip.stackId : state.mode === "stacks" ? state.stackView : null;
  ss.value = c ? (stackById(c.stackId) ? c.stackId : "") : (stackById(stackFallback) ? stackFallback : "");
  $("#fDelete").hidden = !c;
  $("#editorMoves").hidden = !c || c.done || isLater(c);
  $("#fSnooze").value = c && isLater(c) ? toInput(new Date(c.snoozeUntil)) : "";
  $("#fSnooze").min = toInput(new Date());
  $("#snoozeChips").replaceChildren(...quickTimes().map(([label, d]) =>
    el("button", { type: "button", class: "chip-btn", "data-v": toInput(d),
      onclick: () => { $("#fSnooze").value = toInput(d); renderSnooze(); } }, label)));
  $("#snoozeBox").hidden = Boolean(c?.done);
  $("#repeatBox").hidden = Boolean(c?.done);
  const r = c?.repeat;
  $("#fRepeat").value = r?.freq || "";
  $("#fRepeatTime").value = r?.time || "08:00";
  $("#fRepeatDom").value = r?.dom || new Date().getDate();
  repeatDays = r?.days ? [...r.days] : [new Date().getDay()];
  renderRepeat();
  renderSnooze();
  $("#snoozeBox").open = Boolean(opts.snooze);
  $("#repeatBox").open = false;
  $("#editor").showModal();
  if (opts.snooze) setTimeout(() => $("#snoozeBox").scrollIntoView({ block: "center" }), 60);
  else if (!c) setTimeout(() => $("#fTitle").focus(), 60);
}

function saveEditor(extra = {}) {
  const title = $("#fTitle").value.trim();
  if (!title) { $("#fTitle").reportValidity(); return; }
  const stackId = $("#fStack").value || null;
  const prev = editing ? findCard(editing) : null;
  let snoozeUntil = null;
  if ($("#fSnooze").value && !prev?.done) {
    snoozeUntil = new Date($("#fSnooze").value).getTime();
    if (!(snoozeUntil > Date.now())) { renderSnooze(); $("#snoozeBox").open = true; $("#fSnooze").focus(); return; }
  }
  const repeat = prev?.done ? (prev.repeat || null) : readRepeat();
  if (repeat?.freq === "weekly" && !repeat.days.length) { renderRepeat(); $("#repeatBox").open = true; $("#repeatBox").scrollIntoView({ block: "center" }); return; }
  const data = { title, notes: $("#fNotes").value.trimEnd(), deckId: $("#fDeck").value || null, stackId, snoozeUntil, repeat, ...extra };
  if (prev && isLater(prev) && !snoozeUntil) { data.backAt = Date.now(); data.order = orderBounds().min - 1; }
  if (stackId && prev?.stackId !== stackId) data.stackOrder = nextStackOrder(stackId);
  if (editing) {
    safe(store.updateCard(editing, data));
  } else {
    const id = newId();
    const card = { order: orderBounds().max + 1, done: false, doneAt: null, createdAt: Date.now(), ...data };
    if (stackId && data.stackOrder == null) card.stackOrder = nextStackOrder(stackId);
    // Added while flipping through? Put it at the back of the stack you're working on.
    if (flip && !snoozeUntil && fitsFlip(card)) {
      flip.ids.push(id);
      setTimeout(() => toast("Added to the back of this stack"), 0);
    }
    safe(store.setCard(id, card));
    if (flip) renderFlip();
  }
  $("#editor").close();
  if (snoozeUntil && snoozeUntil !== prev?.snoozeUntil) {
    toast(`⏰ Saved for later. Back ${fmtWhen(snoozeUntil)}`);
    scheduleWake();
  }
}

function deleteEditing() {
  const c = findCard(editing);
  if (!c) return;
  safe(store.deleteCard(c.id));
  $("#editor").close();
  toast("Card deleted", () => safe(store.setCard(c.id, withoutId(c))));
}

/* ---------------- pile actions ---------------- */

function openDeck(id, kind = "pile") {
  editingDeck = id;
  editingKind = kind;
  const d = kind === "stack" ? stackById(id) : deckById(id);
  $("#dName").value = d?.name ?? "";
  $("#dName").placeholder = kind === "stack" ? "Stack name (e.g. Today, Saturday chores)" : "Pile name (e.g. Work, House, Errands)";
  $("#dHeading").textContent = `${d ? "Edit" : "New"} ${kind}`;
  $("#dDelete").textContent = `Delete ${kind}`;
  $("#dDelete").hidden = !d;
  $("#deckDialog").showModal();
  setTimeout(() => $("#dName").focus(), 60);
}

function saveDeck() {
  const name = $("#dName").value.trim();
  if (!name) return;
  if (editingKind === "stack") {
    if (editingDeck) safe(store.updateStack(editingDeck, { name }));
    else {
      const id = newId();
      state.stackView = id;
      state.stacks.push({ id, name, order: Date.now() }); // show it right away
      safe(store.setStack(id, { name, order: Date.now(), createdAt: Date.now() }));
    }
    $("#deckDialog").close();
    render();
    return;
  }
  if (editingDeck) {
    safe(store.updateDeck(editingDeck, { name }));
  } else {
    const id = newId();
    state.view = id;
    safe(store.setDeck(id, { name, order: Date.now(), createdAt: Date.now() }));
  }
  $("#deckDialog").close();
  render();
}

function deleteDeck() {
  if (editingKind === "stack") {
    const s = stackById(editingDeck);
    if (!s) return;
    const cards = state.cards.filter((c) => c.stackId === s.id);
    if (!confirm(`Delete the "${s.name}" stack? Its cards stay in your piles.`)) return;
    cards.forEach((c) => safe(store.updateCard(c.id, { stackId: null })));
    safe(store.deleteStack(s.id));
    state.stackView = null;
    $("#deckDialog").close();
    render();
    return;
  }
  const d = deckById(editingDeck);
  if (!d) return;
  const cards = state.cards.filter((c) => c.deckId === d.id);
  const msg = cards.length
    ? `Delete the "${d.name}" pile? Its ${cards.length} card${cards.length === 1 ? "" : "s"} will move to Unsorted.`
    : `Delete the "${d.name}" pile?`;
  if (!confirm(msg)) return;
  cards.forEach((c) => safe(store.updateCard(c.id, { deckId: null })));
  safe(store.deleteDeck(d.id));
  state.view = "all";
  $("#deckDialog").close();
  render();
}

/* ---------------- flip-through mode ---------------- */

function openFlip() {
  startFlip(cardsFor(state.view), { view: state.view, label: viewName(state.view) });
}

function fitsFlip(card) {
  if (flip.stackId) return card.stackId === flip.stackId;
  if (flip.view === "all") return true;
  if (flip.view === "unsorted") return !deckById(card.deckId);
  return card.deckId === flip.view;
}

function startFlip(list, opts) {
  if (!list.length) return;
  flip = { ids: list.map((c) => c.id), i: 0, flipped: false, view: null, stackId: null, ...opts };
  $("#flip").hidden = false;
  document.body.classList.add("no-scroll");
  renderFlip("in-up");
}

function closeFlip() {
  flip = null;
  $("#flip").hidden = true;
  document.body.classList.remove("no-scroll");
}

function renderFlip(anim) {
  // Drop cards that were finished or deleted (here or on another device).
  flip.ids = flip.ids.filter((id) => { const c = findCard(id); return c && isActive(c); });
  const n = flip.ids.length;
  flip.i = Math.max(0, Math.min(flip.i, n - 1));

  $("#flipCount").textContent = n ? `${flip.i + 1} of ${n} · ${flip.label}` : flip.label;
  $("#flipPrev").disabled = !n || flip.i === 0;
  $("#flipNext").disabled = !n || flip.i >= n - 1;
  $("#flipLater").disabled = n < 2;
  $("#flipDone").disabled = !n;
  $("#flipEdit").hidden = !n;

  const stage = $("#flipStage");
  if (!n) {
    stage.dataset.key = "";
    stage.replaceChildren(el("div", { class: "flip-card in-up" },
      el("div", { class: "card big face cleared" },
        el("div", { class: "card-head" }, flip.stackId ? "Stack finished" : "Stack cleared"),
        el("p", { class: "big-notes" }, "Every card in this stack is done. Nice work."))));
    return;
  }

  const c = findCard(flip.ids[flip.i]);
  const pile = deckById(c.deckId)?.name ?? "Unsorted";
  const repShort = c.repeat?.freq ? ` · 🔁 ${describeRepeat(c.repeat, true)}` : "";
  const key = [c.id, c.title, c.notes, pile, repShort].join("|");
  const existing = stage.querySelector(".flip-card");
  if (existing && stage.dataset.key === key && !anim) {
    existing.classList.toggle("flipped", flip.flipped);
    return;
  }
  stage.dataset.key = key;
  stage.replaceChildren(el("div", {
      class: `flip-card ${flip.flipped ? "flipped" : ""} ${anim ?? ""}`,
      role: "button",
      "aria-label": "Flip card",
      onclick: toggleFlip,
    },
    el("div", { class: "flip-inner" },
      el("div", { class: "card big face front" },
        el("div", { class: "card-head" }, el("span", { class: "pile-tag" }, pile + repShort)),
        el("div", { class: "big-title" }, c.title),
        c.notes ? el("span", { class: "has-notes" }, "notes on back ↻") : null),
      el("div", { class: "card big face back" },
        el("div", { class: "card-head small" }, c.title),
        el("div", { class: "big-notes" }, c.notes || "No notes on this card.")))
  ));
}

let swallowClick = false;
function toggleFlip() {
  if (swallowClick) { swallowClick = false; return; }
  flip.flipped = !flip.flipped;
  $("#flipStage .flip-card")?.classList.toggle("flipped", flip.flipped);
}

function go(step) {
  if (!flip) return;
  const j = flip.i + step;
  if (j < 0 || j >= flip.ids.length) return;
  flip.i = j;
  flip.flipped = false;
  renderFlip(step > 0 ? "in-right" : "in-left");
}

function flipDone() {
  if (!flip?.ids.length) return;
  const id = flip.ids[flip.i];
  const c = findCard(id);
  if (!c) return;
  $("#flipStage .flip-card")?.classList.add("toss");
  $("#flipDone").disabled = true;
  setTimeout(() => {
    if (!flip) return;
    const at = flip.i;
    flip.ids.splice(at, 1);
    flip.flipped = false;
    complete(c, () => { if (flip) { flip.ids.splice(at, 0, id); flip.i = at; renderFlip("in-up"); } });
    renderFlip("in-up");
  }, 260);
}

function flipLater() {
  if (!flip || flip.ids.length < 2) return;
  const wasLast = flip.i === flip.ids.length - 1;
  const [id] = flip.ids.splice(flip.i, 1);
  flip.ids.push(id);
  if (wasLast) flip.i = 0;
  flip.flipped = false;
  safe(store.updateCard(id, flip.stackId ? { stackOrder: nextStackOrder(flip.stackId) } : { order: orderBounds().max + 1 }));
  renderFlip("in-right");
  toast("Moved to the back of the stack");
}

/* ---------------- wiring ---------------- */

function wireEvents() {
  $("#fab").onclick = () => openEditor(null);
  $("#modeCards").onclick = () => setMode("cards");
  $("#modeStacks").onclick = () => setMode("stacks");
  $("#stackEditBtn").onclick = () => openDeck(state.stackView, "stack");
  $("#addToStackBtn").onclick = openPicker;
  $("#startBtn").onclick = () => {
    const s = stackById(state.stackView);
    if (s) startFlip(stackCards(s.id), { stackId: s.id, label: s.name });
  };
  $("#pickerList").addEventListener("change", updatePickerCount);
  $("#pickerCancel").onclick = () => $("#picker").close();
  $("#pickerForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const sid = state.stackView;
    let next = nextStackOrder(sid);
    for (const box of $("#pickerList").querySelectorAll("input:checked")) {
      safe(store.updateCard(box.value, { stackId: sid, stackOrder: next++ }));
    }
    $("#picker").close();
  });
  $("#flipBtn").onclick = openFlip;
  $("#deckEditBtn").onclick = () => openDeck(state.view, "pile");

  $("#editorForm").addEventListener("submit", (e) => { e.preventDefault(); saveEditor(); });
  $("#fCancel").onclick = () => $("#editor").close();
  $("#fDelete").onclick = deleteEditing;
  $("#editorMoves").addEventListener("click", (e) => {
    const m = e.target.closest("[data-move]")?.dataset.move;
    if (!m) return;
    const { min, max } = orderBounds();
    saveEditor({ order: m === "top" ? min - 1 : max + 1 });
    toast(m === "top" ? "Moved to the top of the stack" : "Moved to the bottom of the stack");
  });

  $("#deckForm").addEventListener("submit", (e) => { e.preventDefault(); saveDeck(); });
  $("#dCancel").onclick = () => $("#deckDialog").close();
  $("#dDelete").onclick = deleteDeck;

  // Tap outside a dialog to close it.
  for (const d of document.querySelectorAll("dialog")) {
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  }

  $("#flipClose").onclick = closeFlip;
  $("#flipEdit").onclick = () => flip?.ids.length && openEditor(flip.ids[flip.i]);
  $("#flipPrev").onclick = () => go(-1);
  $("#flipNext").onclick = () => go(1);
  $("#flipDone").onclick = flipDone;
  $("#flipLater").onclick = flipLater;
  $("#flipAdd").onclick = () => openEditor(null);
  $("#flipSnooze").onclick = () => flip?.ids.length && openEditor(flip.ids[flip.i], { snooze: true });
  $("#fSnooze").addEventListener("input", renderSnooze);
  $("#repeatDays").replaceChildren(...DOW.map((d, i) => el("button", {
    type: "button", class: "chip-btn day-chip", "data-d": i, "aria-label": d,
    onclick: () => { repeatDays = repeatDays.includes(i) ? repeatDays.filter((x) => x !== i) : [...repeatDays, i]; renderRepeat(); },
  }, d.slice(0, 2))));
  for (const id of ["#fRepeat", "#fRepeatTime", "#fRepeatDom"]) $(id).addEventListener("input", renderRepeat);
  $("#snoozeClear").onclick = () => { $("#fSnooze").value = ""; renderSnooze(); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && store) { render(); scheduleWake(); } });

  // Swipe left/right in flip mode.
  let sx = 0, sy = 0;
  const stage = $("#flipStage");
  stage.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
      swallowClick = true;
      setTimeout(() => (swallowClick = false), 400);
      go(dx < 0 ? 1 : -1);
    }
  });

  // Keyboard shortcuts in flip mode.
  document.addEventListener("keydown", (e) => {
    if (document.querySelector(".party")) { if (e.key === "Escape" || e.key === "Enter") closeParty(); return; }
    if (!flip || document.querySelector("dialog[open]")) return;
    if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === " ") { e.preventDefault(); toggleFlip(); }
    else if (e.key === "Escape") closeFlip();
    else if (e.key.toLowerCase() === "d") flipDone();
    else if (e.key.toLowerCase() === "l") flipLater();
  });
}

function start(s) {
  store = s;
  Object.assign(state, { decks: [], cards: [], stacks: [], view: "all", stackView: null, loaded: false });
  $("#signin").hidden = true;
  $("#app").hidden = false;
  $("#fab").hidden = false;
  render();
  unsubscribe = store.subscribe(
    (data) => {
      const viewWasDeck = state.decks.some((d) => d.id === state.view);
      state.decks = data.decks;
      state.cards = data.cards;
      state.stacks = data.stacks || [];
      state.loaded = true;
      queueMicrotask(scheduleWake);
      if (viewWasDeck && !deckById(state.view)) state.view = "all"; // pile deleted elsewhere
      render();
    },
    (err) => {
      console.error(err);
      banner(err.code === "permission-denied"
        ? "Firebase blocked access to your cards. Make sure you published the rules from firestore.rules."
        : `Couldn't load your cards: ${err.message}`, true);
    }
  );
}

function stop() {
  unsubscribe?.();
  unsubscribe = null;
  store = null;
  if (flip) closeFlip();
  $("#app").hidden = true;
  $("#fab").hidden = true;
}

function renderAccount(user, onSignOut) {
  const a = $("#account");
  if (user) {
    a.replaceChildren(
      el("span", { class: "who" }, user.displayName?.split(" ")[0] || user.email || ""),
      el("button", { class: "btn ghost light small", onclick: onSignOut }, "Sign out"));
  } else if (store?.mode === "demo") {
    a.replaceChildren(el("span", { class: "chip" }, "Demo"));
  } else {
    a.replaceChildren();
  }
}

async function init() {
  wireEvents();

  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    banner("Demo mode: cards are saved in this browser only. Add your Firebase settings to firebase-config.js to sync across devices.");
    start(makeLocalStore());
    renderAccount(null);
    return;
  }

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import(SDK + "firebase-app.js"),
      import(SDK + "firebase-auth.js"),
      import(SDK + "firebase-firestore.js"),
    ]);
    const app = appMod.initializeApp(firebaseConfig);
    const auth = authMod.getAuth(app);
    let db;
    try {
      // Offline cache: the app keeps working with no signal and syncs when you're back online.
      db = fsMod.initializeFirestore(app, {
        localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
      });
    } catch {
      db = fsMod.getFirestore(app);
    }

    $("#signinBtn").onclick = async () => {
      const provider = new authMod.GoogleAuthProvider();
      try {
        await authMod.signInWithPopup(auth, provider);
      } catch (e) {
        if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
          return authMod.signInWithRedirect(auth, provider);
        }
        if (e.code === "auth/unauthorized-domain") {
          banner(`Sign-in isn't allowed from ${location.hostname} yet. In Firebase, go to Authentication → Settings → Authorized domains and add it.`, true);
        } else if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") {
          banner(`Sign-in failed: ${e.message}`, true);
        }
      }
    };

    authMod.onAuthStateChanged(auth, (user) => {
      stop();
      if (user) {
        banner("");
        start(makeFirebaseStore(db, fsMod, user.uid));
        renderAccount(user, () => authMod.signOut(auth));
      } else {
        $("#signin").hidden = false;
        renderAccount(null);
      }
    });
  } catch (e) {
    console.error(e);
    banner(`Couldn't load Firebase: ${e.message}`, true);
  }
}

init();
