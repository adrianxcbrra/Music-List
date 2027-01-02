const GENRES = {
  "Metal": ["metal","grindcore","deathcore"],
  "Punk & Hardcore": ["punk","hardcore","emo"],
  "Hip-Hop & Rap": ["hip hop","rap","trap","drill"],
  "R&B & Soul": ["r&b","rnb","soul","funk"],
  "Jazz": ["jazz","swing","bebop"],
  "Blues": ["blues"],
  "Country & Folk": ["country","folk","americana","bluegrass","singer songwriter"],
  "Classical": ["classical","opera","baroque","orchestral","choral"],
  "Reggae": ["reggae","dub","dancehall","ska"],
  "Latin": ["latin","salsa","reggaeton","bachata","cumbia","bossa nova"],
  "Electronic": ["electronic","electro","house","techno","trance","ambient","drum and bass","dubstep","edm","synthwave"],
  "Rock": ["rock","shoegaze","grunge"],
  "Pop": ["pop"],
  "Soundtrack": ["soundtrack","score"],
};
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let items = new Map(), genre = "All", run = 0, last = 0, limit = 120;
const saved = new Map();

function classify(tags) {
  const scores = {};
  for (const tag of tags) {
    const words = ` ${(tag.name || "").toLowerCase().replace(/-/g, " ")} `;
    const hit = Object.keys(GENRES).find((g) => GENRES[g].some((k) => words.includes(` ${k} `)));
    if (hit) scores[hit] = (scores[hit] || 0) + Math.max(tag.count || 1, 1);
  }
  return Object.keys(scores).sort((a, b) => scores[b] - scores[a])[0] || "Unsorted";
}
const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") || s;
function add(item) {
  const key = norm(item.artist) + "|" + norm(item.title);
  item.date = item.date || $("#day").value;
  const old = items.get(key);
  if (!old) items.set(key, item);
  else if (old.genre === "Unsorted") old.genre = item.genre;
}

async function mb(path) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(Math.max(0, last + 1100 - Date.now()));
    last = Date.now();
    try {
      const res = await fetch("https://musicbrainz.org/ws/2/" + path);
      if (res.ok) return await res.json();
    } catch (e) { /* retry */ }
    await sleep(2000 * (attempt + 1));
  }
  throw new Error("MusicBrainz did not respond");
}

// Deezer does not allow plain fetch from web pages, so use its JSONP option.
let jsonpId = 0;
function deezer(path) {
  return new Promise((resolve) => {
    const name = "dz" + ++jsonpId, script = document.createElement("script");
    const done = (data) => { clearTimeout(timer); window[name] = () => {}; script.remove(); resolve(data); };
    const timer = setTimeout(() => done(null), 10000);
    window[name] = (json) => done(json.data || null);
    script.onerror = () => done(null);
    script.src = `https://api.deezer.com/${path}${path.includes("?") ? "&" : "?"}output=jsonp&callback=${name}`;
    document.head.append(script);
  });
}

async function loadDeezer(day, id) {
  const list = await deezer("genre");
  if (!list) return false;
  const genres = [...list.filter((g) => g.id !== 0), { id: 0, name: "Unsorted" }];
  for (const g of genres) {
    const albums = await deezer(`editorial/${g.id}/releases?limit=100`);
    if (id !== run) return true;
    for (const a of albums || []) {
      if (a.release_date !== day) continue;
      const family = classify([{ name: g.name }]);
      add({ artist: a.artist?.name || "", title: a.title || "", type: a.record_type || "album",
            link: a.link, cover: a.cover_medium, genre: family === "Unsorted" ? g.name : family });
    }
    draw();
    await sleep(150);
  }
  return true;
}

async function loadMusicBrainz(day, id) {
  const q = encodeURIComponent(`date:${day}`);
  for (let offset = 0, total = 1; offset < total; offset += 100) {
    const data = await mb(`release?query=${q}&fmt=json&limit=100&offset=${offset}`);
    if (id !== run) return;
    total = data.count;
    const page = data.releases.filter((r) => r.date === day);
    const ids = [...new Set(page.flatMap((r) => (r["artist-credit"] || []).map((c) => c.artist?.id).filter(Boolean)))];
    const tags = {};
    for (let i = 0; i < ids.length; i += 50) {
      const query = encodeURIComponent(ids.slice(i, i + 50).map((x) => "arid:" + x).join(" OR "));
      const found = await mb(`artist?query=${query}&fmt=json&limit=100`).catch(() => ({ artists: [] }));
      for (const a of found.artists) tags[a.id] = a.tags || [];
    }
    if (id !== run) return;
    for (const r of page) {
      const credit = r["artist-credit"] || [], group = r["release-group"] || {};
      add({ artist: credit.map((c) => c.name + (c.joinphrase || "")).join(""), title: r.title,
            type: group["primary-type"] || "Unknown", extra: group["secondary-types"] || [], link: `https://musicbrainz.org/release/${r.id}`,
            cover: `https://coverartarchive.org/release-group/${group.id}/front-250`,
            genre: classify(credit.flatMap((c) => tags[c.artist?.id] || [])) });
    }
    draw(`Loading… ${Math.min(offset + 100, total)} of ${total} checked`);
    if (!data.releases.length) break;
  }
}

const el = (tag, text) => { const n = document.createElement(tag); if (text) n.textContent = text; return n; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const typeOf = (i) => [cap(String(i.type).toLowerCase() === "ep" ? "EP" : String(i.type)), ...(i.extra || [])];
const sourceOf = (i) => !i.link ? "Added by hand" : i.link.includes("youtube.com") ? "YouTube" : i.link.includes("deezer.com") ? "Deezer" : "MusicBrainz";

function fill(id, label, values) {
  const box = $(id), chosen = box.value;
  const list = [...new Set(values)].sort();
  if (chosen && !list.includes(chosen)) list.unshift(chosen);
  box.replaceChildren(new Option(label, ""), ...list.map((v) => new Option(v, v)));
  box.value = chosen;
}

const VERSION = "v5";
let current = []; // what Discover is showing, for Surprise me
let note = "";
function draw(message) {
  if (message !== undefined) note = message;
  const all = [...items.values()].sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
  fill("#type", "All types", all.flatMap(typeOf));
  fill("#style", "All styles", all.map((i) => i.style).filter(Boolean));
  fill("#source", "All sources", all.map(sourceOf));
  const q = $("#search").value.toLowerCase(), type = $("#type").value, style = $("#style").value, source = $("#source").value;
  const pool = all.filter((i) => (!type || typeOf(i).includes(type)) && (!style || i.style === style) &&
    (!source || sourceOf(i) === source) && `${i.artist} ${i.title}`.toLowerCase().includes(q));
  const shown = pool.filter((i) => genre === "All" || i.genre === genre);
  current = shown;
  const counts = {};
  for (const i of pool) counts[i.genre] = (counts[i.genre] || 0) + 1;
  const names = ["All", ...Object.keys(counts).sort((a, b) => (a === "Unsorted") - (b === "Unsorted") || a.localeCompare(b))];
  if (!names.includes(genre)) names.push(genre);
  $("nav").replaceChildren(...names.map((name) => {
    const b = el("button", `${name} (${name === "All" ? pool.length : counts[name] || 0})`);
    b.className = name === genre ? "on" : "";
    b.onclick = () => { genre = name; limit = 120; draw(); };
    return b;
  }));
  $("#status").textContent = `${shown.length} releases${note ? " · " + note : ""} · ${VERSION}`;
  $("#more").hidden = shown.length <= limit;
  $("main").replaceChildren(...shown.slice(0, limit).map((i) => {
    const a = el("a"); a.href = i.link; a.onclick = (e) => { e.preventDefault(); showDetails(i); };
    const art = el("div", "♪"); art.className = "art";
    const img = el("img"); img.loading = "lazy"; img.alt = ""; img.onerror = () => img.remove(); img.src = i.cover || "";
    art.append(img);
    a.append(art, el("b", i.title), el("span", i.artist), el("span", [typeOf(i).join(", "), i.style || i.genre].join(" · ")));
    return a;
  }));
}

// Each saved day is downloaded once, then reused.
function getSaved(day) {
  if (!saved.has(day)) {
    saved.set(day, fetch(`data/${day}.json`, { cache: "no-cache" })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((list) => { if (!list) saved.delete(day); return list; }));
  }
  return saved.get(day);
}

const css = el("style", `
dialog{width:min(560px,92vw);max-height:90vh;box-sizing:border-box;border:0;border-radius:16px;padding:20px;background:#18181f;color:#f2f2f5;overflow:auto}
dialog::backdrop{background:rgba(0,0,0,.75)}
dialog span,dialog b{white-space:normal}
dialog img{display:block;width:min(260px,100%);margin:12px auto;border-radius:12px}
dialog iframe{width:100%;aspect-ratio:16/9;border:0;border-radius:12px;margin:12px 0}
dialog ol{padding-left:24px} dialog li{margin:6px 0}
dialog .links{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
dialog .links a{padding:8px 14px;border-radius:99px;background:#2a2a35}`);
const box = el("dialog");
document.head.append(css);
document.body.append(box);
box.onclick = (e) => { if (e.target === box) box.close(); };
box.onclose = () => box.replaceChildren(); // also stops any video

const clock = (ms) => ms ? `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}` : "";
const details = new Map();
async function fetchDetails(i) {
  const source = sourceOf(i);
  if (source === "MusicBrainz") {
    const id = i.link.split("/").pop();
    const r = await mb(`release/${id}?inc=recordings+labels+artist-credits+artist-rels+recording-level-rels+work-rels+work-level-rels&fmt=json`);
    const media = r.media || [], all = media.flatMap((m) => m.tracks || []);
    // Group names by role: producer, mix, composer, instrument and so on.
    const credits = new Map();
    const credit = (rel) => {
      if (!rel.artist) return;
      const extra = (rel.attributes || []).join(", ");
      const role = ["instrument", "vocal"].includes(rel.type) && extra ? extra : rel.type;
      if (!credits.has(role)) credits.set(role, new Set());
      credits.get(role).add(rel.artist.name);
    };
    (r.relations || []).forEach(credit);
    for (const t of all) {
      for (const rel of t.recording?.relations || []) {
        credit(rel);
        (rel.work?.relations || []).forEach(credit);
      }
    }
    const info = r["label-info"] || [], join = (list) => [...new Set(list.filter(Boolean))].join(", ");
    return {
      label: join(info.map((l) => l.label?.name)),
      data: [["Catalog number", join(info.map((l) => l["catalog-number"]))], ["Format", join(media.map((m) => m.format))],
             ["Country", r.country], ["Status", r.status], ["Barcode", r.barcode], ["Tracks", all.length || ""],
             ["Total length", clock(all.reduce((sum, t) => sum + (t.length || 0), 0))]],
      credits: [...credits].map(([role, names]) => [role, [...names].join(", ")]),
      tracks: all.map((t) => {
        const by = (t["artist-credit"] || []).map((c) => c.name + (c.joinphrase || "")).join("");
        return [by && by !== i.artist ? `${t.title} - ${by}` : t.title, clock(t.length)];
      }),
    };
  }
  // Deezer: only the track list is available this way.
  const list = await deezer(`album/${i.link.split("?")[0].split("/").pop()}/tracks?limit=100`);
  if (!list) throw new Error("no tracks");
  return { label: "", tracks: list.map((t) => [t.title, clock(t.duration * 1000)]) };
}

async function showDetails(i, theirs) {
  const close = el("button", "✕ Close");
  close.onclick = () => box.close();
  box.replaceChildren(close);
  const video = sourceOf(i) === "YouTube" && new URL(i.link).searchParams.get("v");
  if (video) {
    const frame = el("iframe");
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video)}`;
    frame.allow = "encrypted-media; fullscreen; picture-in-picture";
    frame.title = i.title;
    box.append(frame);
  } else if (i.cover) {
    const img = el("img"); img.alt = ""; img.onerror = () => img.remove(); img.src = i.cover;
    box.append(img);
  }
  box.append(el("h2", i.title), el("b", i.artist));
  const facts = [["Released", i.date], ["Type", typeOf(i).join(", ")], ["Genre", i.genre], ["Style", i.style]];
  for (const [name, value] of facts) if (value) box.append(el("span", `${name}: ${value}`));
  const info = el("div");
  const links = el("div"); links.className = "links";
  const words = encodeURIComponent(`${i.artist} ${i.title}`);
  for (const [name, url] of [...(i.link ? [[`Source: ${sourceOf(i)}`, i.link]] : []),
      ["Search Bandcamp", `https://bandcamp.com/search?q=${words}`],
      ["Search YouTube", `https://www.youtube.com/results?search_query=${words}`]]) {
    const a = el("a", name); a.href = url; a.target = "_blank"; a.rel = "noopener";
    links.append(a);
  }
  box.append(links, theirs ? theirView(theirs) : journalControls(i), info);
  if (!box.open) box.showModal();
  box.scrollTop = 0;
  // Only releases have track lists here.
  if (video || !i.link || /musicbrainz\.org\/(release-group|recording)\//.test(i.link)) return;
  info.append(el("p", "Loading tracks…"));
  try {
    if (!details.has(i.link)) details.set(i.link, await fetchDetails(i));
    const d = details.get(i.link);
    const tracks = el("ol");
    d.tracks.forEach(([title, length], n) => {
      const li = el("li", length ? `${title} (${length}) ` : `${title} `);
      // Songs can be journaled on their own.
      if (me && !theirs) li.append(button("Journal", () => showDetails({ ...i, key: `${i.link}#${n + 1}`, title, type: "Song" })));
      tracks.append(li);
    });
    const data = [["Label", d.label], ...(d.data || [])].filter(([, v]) => v).map(([n, v]) => el("span", `${n}: ${v}`));
    const credits = (d.credits || []).map(([role, names]) => el("span", `${cap(role)}: ${names}`));
    info.replaceChildren(...data, el("h3", "Songs"), d.tracks.length ? tracks : el("p", "No track list yet."),
      el("h3", "Credits"), ...(credits.length ? credits : [el("p", "No credits listed for this release.")]));
  } catch (e) {
    info.replaceChildren(el("p", "Couldn't load the tracks. Close this and tap again to retry."));
  }
}

const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);

async function load() {
  const start = $("#day").value, id = ++run;
  if (!start) return;
  let end = $("#end").value;
  if (!end || end < start) end = $("#end").value = start;
  const days = [];
  for (let d = start; d <= end && days.length < 31; d = shift(d, 1)) days.push(d);
  items = new Map(); genre = "All"; limit = 120;
  draw("Loading…");
  const lists = await Promise.all(days.map(getSaved));
  if (id !== run) return;
  lists.forEach((list, n) => (list || []).forEach((i) => add({ ...i, date: days[n] })));
  if (days.length === 1) {
    getSaved(shift(start, -1)); getSaved(shift(start, 1));
    if (lists[0]) return draw("");
    const problems = [];
    if (!(await loadDeezer(start, id))) problems.push("Deezer unavailable");
    try { await loadMusicBrainz(start, id); }
    catch (e) { problems.push("MusicBrainz unavailable, press Refresh"); }
    if (id === run) draw(problems.join(" · "));
    return;
  }
  const missing = lists.filter((l) => !l).length;
  draw(missing ? `${missing} of ${days.length} days not collected yet` : "");
}

const step = (n) => {
  if (!$("#day").value) return;
  $("#day").value = $("#end").value = shift($("#day").value, n);
  load();
};
const now = new Date();
$("#day").value = $("#end").value = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
$("#day").onchange = load;
$("#end").onchange = load;
$("#prev").onclick = () => step(-1);
$("#next").onclick = () => step(1);
$("#refresh").onclick = () => { saved.clear(); load(); };
for (const id of ["#search", "#type", "#style", "#source"]) $(id).oninput = () => { limit = 120; draw(); };
$("#more").onclick = () => { limit += 120; draw(); };
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
load();

/* ---------- Personal journals ---------- */
const db = window.supabase && window.SUPABASE_URL ? window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_KEY) : null;
const profileId = new URLSearchParams(location.search).get("u");
let me = null, mine = { works: new Map(), notes: [] }, viewed = null, view = "discover", tab = "Diary", order = "Newest";

document.head.append(el("style", `
[hidden]{display:none!important}
.top{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
textarea,dialog input,dialog select,#journal select{box-sizing:border-box;width:100%;margin:6px 0;padding:10px;border-radius:10px;border:0;background:#262630;color:inherit;font:inherit}
#journal select{width:auto}
.row{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.entry{display:flex;gap:14px;padding:14px 0;border-bottom:1px solid #2a2a35;cursor:pointer}
.entry .art{width:72px;height:72px;flex:none;font-size:28px}
.entry>div:last-child{min-width:0} .entry p{white-space:pre-wrap;overflow-wrap:anywhere;color:#f2f2f5}
.entry span,.entry b{white-space:normal;margin:0}`));
const top_ = el("div"); top_.className = "top";
const journal = el("section"); journal.id = "journal"; journal.hidden = true;
document.body.prepend(top_);
document.body.append(journal);
const discover = [$("h1"), $("#status"), $(".bar"), $("nav"), $("main"), $("#more").parentElement];

const button = (text, onclick, on) => { const b = el("button", text); b.onclick = onclick; if (on) b.className = "on"; return b; };
const row = (...nodes) => { const d = el("div"); d.className = "row"; d.append(...nodes); return d; };
const field = (type, placeholder) => { const n = el("input"); n.type = type; n.placeholder = placeholder; n.setAttribute("aria-label", placeholder); return n; };
const safe = (url) => (/^https:\/\//.test(url || "") ? url : "");
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const keyOf = (i) => i.key || i.link || `manual:${norm(i.artist)}|${norm(i.title)}`;
const snapshot = (i) => ({ artist: i.artist, title: i.title, type: i.type, link: i.link || "", cover: i.cover || "", genre: i.genre || "", date: i.date || "" });
const check = ({ data, error }) => { if (error) { alert("Couldn't save or load: " + error.message); throw error; } return data; };

function show(next) {
  view = next;
  discover.forEach((n) => (n.hidden = view !== "discover"));
  journal.hidden = view === "discover";
  drawTop();
  drawShelf();
  if (view !== "discover") drawJournal();
}

// Surprise me, and a strip of works saved for later.
const shelf = el("div"); shelf.id = "shelf";
$(".bar").before(shelf);
function drawShelf() {
  shelf.hidden = view !== "discover";
  const surprise = button("🎲 Surprise me", () => {
    if (current.length) showDetails(current[Math.floor(Math.random() * current.length)]);
  });
  const saved_ = [...mine.works.values()].filter((w) => w.later).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const strip = el("div"); strip.className = "strip";
  strip.append(...saved_.slice(0, 30).map((w) => {
    const b = button(w.data.title, () => showDetails({ ...w.data, key: w.key, link: safe(w.data.link) }));
    b.title = `${w.data.title} by ${w.data.artist}`;
    b.setAttribute("aria-label", b.title);
    if (safe(w.data.cover)) { const img = el("img"); img.alt = ""; img.onerror = () => img.remove(); img.src = w.data.cover; b.append(img); }
    return b;
  }));
  const side = el("div");
  side.append(el("h3", "Saved for later"), saved_.length ? strip
    : el("p", me ? "Nothing saved yet. Open a work and tap Save for later." : "Sign in to see the works you saved."));
  shelf.replaceChildren(surprise, side);
}

function drawTop() {
  const nodes = [button("Discover", () => show("discover"), view === "discover"),
    button("My Journal", () => (me ? show("mine") : signIn()), view === "mine")];
  if (viewed) nodes.push(button(`${viewed.name || "Someone"}'s journal`, () => show("theirs"), view === "theirs"));
  nodes.push(me ? button("Sign out", () => db.auth.signOut()) : button("Sign in", signIn));
  top_.replaceChildren(...nodes);
}

function openBox(...nodes) {
  box.replaceChildren(button("✕ Close", () => box.close()), ...nodes);
  if (!box.open) box.showModal();
}

function signIn() {
  if (!db) return openBox(el("p", "Journals aren't set up yet. Add your Supabase address and key in index.html."));
  const name = field("text", "Display name (new accounts)"), email = field("email", "Email"), pass = field("password", "Password (8+ characters)");
  const message = el("p");
  const go = async (create) => {
    if (create && (!name.value.trim() || pass.value.length < 8)) return (message.textContent = "Enter a display name and at least 8 characters.");
    const login = { email: email.value.trim(), password: pass.value };
    const { data, error } = create
      ? await db.auth.signUp({ ...login, options: { data: { name: name.value.trim() } } })
      : await db.auth.signInWithPassword(login);
    if (error) message.textContent = error.message;
    else if (!data.session) message.textContent = "Check your email to confirm, then sign in.";
    else box.close();
  };
  openBox(el("h2", "Your journal"), name, email, pass,
    row(button("Sign in", () => go(false), true), button("Create account", () => go(true))), message);
}

const toMap = (rows) => new Map(rows.map((w) => [w.key, w]));

async function loadMine() {
  const all = async (table, sort) => {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = check(await db.from(table).select("*").eq("user_id", me.id).order(sort).range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  };
  const [works, notes] = await Promise.all([all("works", "key"), all("notes", "id")]);
  mine = { works: toMap(works), notes };
}

async function save(i, changes) {
  const key = keyOf(i), old = mine.works.get(key);
  const work = { favorite: false, liked: false, later: false, rating: null, lists: [], ...old, ...changes,
    key, user_id: me.id, data: old?.data || snapshot(i), updated_at: new Date().toISOString() };
  check(await db.from("works").upsert(work));
  mine.works.set(key, work);
  drawShelf();
  return work;
}

// The journal controls shown on a work's detail page.
function journalControls(i) {
  const panel = el("div");
  if (!me) { panel.append(row(button("Sign in to journal this", signIn, true))); return panel; }
  const render = () => {
    const key = keyOf(i), w = mine.works.get(key) || { lists: [] };
    const change = async (changes) => { await save(i, changes); render(); if (view === "mine") drawJournal(); };
    const toggle = (name, label) => button(label, () => change({ [name]: !w[name] }), w[name]);
    const rating = el("select"); rating.setAttribute("aria-label", "Your rating");
    rating.append(new Option("Rate 1 to 10", ""), ...Array.from({ length: 10 }, (_, n) => new Option(`${n + 1} / 10`, n + 1)));
    rating.value = w.rating || "";
    rating.onchange = () => change({ rating: Number(rating.value) || null });
    const listName = field("text", "Add to a category, e.g. Rainy days");
    const known = el("datalist"); known.id = "known-lists";
    known.append(...[...new Set([...mine.works.values()].flatMap((x) => x.lists))].map((l) => new Option(l)));
    listName.setAttribute("list", "known-lists");
    const addList = () => { const l = listName.value.trim(); if (l) change({ lists: [...new Set([...w.lists, l])] }); };
    const note = el("textarea"); note.rows = 3; note.placeholder = "Write a journal entry…";
    const date = field("date", "Entry date"); date.value = today();
    const addNote = async () => {
      if (!note.value.trim()) return;
      await save(i, {});
      mine.notes.push(check(await db.from("notes").insert({ key, body: note.value.trim(), entry_date: date.value || today() }).select().single()));
      render(); if (view === "mine") drawJournal();
    };
    const entries = mine.notes.filter((n) => n.key === key).map((n) => {
      const d = el("div");
      d.append(el("span", n.entry_date), el("span", n.body), button("Delete entry", async () => {
        if (!confirm("Delete this entry?")) return;
        check(await db.from("notes").delete().eq("id", n.id));
        mine.notes = mine.notes.filter((x) => x.id !== n.id); render(); if (view === "mine") drawJournal();
      }));
      return d;
    });
    panel.replaceChildren(el("h3", "Your journal"),
      row(toggle("favorite", "★ Favorite"), toggle("liked", "♥ Like"), toggle("later", "＋ Save for later")), rating,
      row(...w.lists.map((l) => button(`${l} ✕`, () => change({ lists: w.lists.filter((x) => x !== l) })))),
      listName, known, button("Add category", addList), note, date, button("Save entry", addNote), ...entries);
    if (mine.works.has(key)) panel.append(row(button("Remove from journal", async () => {
      if (!confirm("Remove this work and its entries?")) return;
      check(await db.from("works").delete().eq("user_id", me.id).eq("key", key));
      mine.works.delete(key); drawShelf(); mine.notes = mine.notes.filter((n) => n.key !== key); render(); if (view === "mine") drawJournal();
    })));
  };
  render();
  return panel;
}

// Add any work, old or new: search MusicBrainz or type it in.
function addWork() {
  const words = field("text", "Song or album name"), artist = field("text", "Artist"), results = el("div");
  const pick = (title, by, type, link = "", cover = "") => showDetails({ title, artist: by, type, link, cover, genre: "", date: "" });
  const search = async (kind) => {
    if (!words.value.trim()) return;
    results.replaceChildren(el("p", "Searching…"));
    const quote = (s) => `"${s.trim().replace(/["\\]/g, " ")}"`;
    const field_ = kind === "recording" ? "recording" : "releasegroup";
    const query = `${field_}:${quote(words.value)}` + (artist.value.trim() ? ` AND artist:${quote(artist.value)}` : "");
    try {
      const data = await mb(`${kind}?query=${encodeURIComponent(query)}&fmt=json&limit=15`);
      const found = data[kind === "recording" ? "recordings" : "release-groups"] || [];
      results.replaceChildren(...found.map((f) => {
        const by = (f["artist-credit"] || []).map((c) => c.name + (c.joinphrase || "")).join("");
        const type = kind === "recording" ? "Song" : f["primary-type"] || "Album";
        return row(button(`${f.title} · ${by} · ${type}`, () => pick(f.title, by, type, `https://musicbrainz.org/${kind}/${f.id}`,
          kind === "release-group" ? `https://coverartarchive.org/release-group/${f.id}/front-250` : "")));
      }));
      if (!found.length) results.replaceChildren(el("p", "Nothing found. Use “Add what I typed”."));
    } catch (e) { results.replaceChildren(el("p", "Search is unavailable right now.")); }
  };
  openBox(el("h2", "Add a work"), words, artist,
    row(button("Search albums", () => search("release-group"), true), button("Search songs", () => search("recording"), true),
      button("Add what I typed", () => words.value.trim() && artist.value.trim() && pick(words.value.trim(), artist.value.trim(), "Work"))),
    results);
}

function drawJournal() {
  const own = view === "mine", source = own ? mine : viewed;
  if (!source) return show("discover");
  const works = [...source.works.values()];
  const categories = [...new Set(works.flatMap((w) => w.lists))].sort();
  const filters = { "All works": () => true, Favorites: (w) => w.favorite, Liked: (w) => w.liked, "Saved for later": (w) => w.later, Rated: (w) => w.rating };
  const names = ["Diary", ...Object.keys(filters), ...categories];
  if (!names.includes(tab)) tab = "Diary";
  const card = (w, note) => {
    const d = el("div"); d.className = "entry";
    const art = el("div", "♪"); art.className = "art";
    if (safe(w.data.cover)) { const img = el("img"); img.alt = ""; img.loading = "lazy"; img.onerror = () => img.remove(); img.src = w.data.cover; art.append(img); }
    const text = el("div");
    const marks = [w.rating && `${w.rating}/10`, w.favorite && "★", w.liked && "♥", w.later && "Later", ...w.lists].filter(Boolean).join(" · ");
    text.append(el("b", w.data.title), el("span", w.data.artist), el("span", marks));
    if (note) text.append(el("p", `${note.entry_date}\n${note.body}`));
    d.append(art, text);
    d.onclick = () => showDetails({ ...w.data, key: w.key, link: safe(w.data.link) }, !own && { work: w, notes: source.notes.filter((n) => n.key === w.key) });
    return d;
  };
  let cards;
  if (tab === "Diary") {
    cards = [...source.notes].sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.id - a.id)
      .filter((n) => source.works.has(n.key)).map((n) => card(source.works.get(n.key), n));
  } else {
    const filter = filters[tab] || ((w) => w.lists.includes(tab));
    cards = works.filter(filter).sort((a, b) =>
      order === "Rating" ? (b.rating || 0) - (a.rating || 0) : order === "Artist" ? a.data.artist.localeCompare(b.data.artist) : b.updated_at.localeCompare(a.updated_at)).map((w) => card(w));
  }
  const sorter = el("select"); sorter.setAttribute("aria-label", "Sort by");
  sorter.append(...["Newest", "Rating", "Artist"].map((o) => new Option(o)));
  sorter.value = order; sorter.onchange = () => { order = sorter.value; drawJournal(); };
  const tools = own ? [button("＋ Add a work", addWork, true),
    button("Copy profile link", async (e) => {
      const url = `${location.origin}${location.pathname}?u=${me.id}`, b = e.target;
      try { await navigator.clipboard.writeText(url); b.textContent = "Copied"; } catch (err) { prompt("Your profile link:", url); }
    }),
    button("Download backup", () => {
      const a = el("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ works, notes: source.notes }, null, 2)], { type: "application/json" }));
      a.download = "music-journal.json"; a.click();
    })] : [];
  journal.replaceChildren(el("h1", own ? `${me.user_metadata?.name || "My"}'s journal` : `${source.name || "Someone"}'s journal`),
    row(...tools), row(...names.map((n) => button(n, () => { tab = n; drawJournal(); }, n === tab)), ...(tab === "Diary" ? [] : [sorter])),
    ...(cards.length ? cards : [el("p", own ? "Nothing here yet. Tap any cover in Discover, or add a work." : "Nothing here yet.")]));
}

// What a visitor sees about someone else's work.
function theirView({ work, notes }) {
  const d = el("div");
  const marks = [work.rating && `Rated ${work.rating}/10`, work.favorite && "Favorite", work.liked && "Liked", work.later && "Saved for later", ...work.lists];
  d.append(el("h3", "Their journal"), el("span", marks.filter(Boolean).join(" · ")), ...notes.map((n) => el("p", `${n.entry_date}: ${n.body}`)));
  return d;
}

if (db) {
  db.auth.onAuthStateChange((event, session) => {
    // Supabase advises against calling it again from inside this handler.
    setTimeout(async () => {
      const user = session?.user || null;
      if (user?.id === me?.id) return;
      me = user; mine = { works: new Map(), notes: [] };
      box.close();
      if (me) await loadMine();
      if (!me && view === "mine") show("discover"); else show(view);
    });
  });
  if (profileId) db.rpc("get_journal", { owner: profileId }).then(({ data, error }) => {
    if (error || !data?.name) return alert("That profile link didn't work.");
    viewed = { name: data.name, works: toMap(data.works), notes: data.notes };
    show("theirs");
  });
}
drawTop();
drawShelf();
