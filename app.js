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
let items = new Map(), genre = "All", run = 0, last = 0;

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
            type: group["primary-type"] || "Unknown", link: `https://musicbrainz.org/release/${r.id}`,
            cover: `https://coverartarchive.org/release-group/${group.id}/front-250`,
            genre: classify(credit.flatMap((c) => tags[c.artist?.id] || [])) });
    }
    draw(`Loading… ${Math.min(offset + 100, total)} of ${total} checked`);
    if (!data.releases.length) break;
  }
}

const el = (tag, text) => { const n = document.createElement(tag); if (text) n.textContent = text; return n; };
let note = "";
function draw(message) {
  if (message !== undefined) note = message;
  const all = [...items.values()].sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
  const q = $("#search").value.toLowerCase();
  const shown = all.filter((i) => (genre === "All" || i.genre === genre) && `${i.artist} ${i.title}`.toLowerCase().includes(q));
  const names = ["All", ...[...new Set(all.map((i) => i.genre))].sort((a, b) => (a === "Unsorted") - (b === "Unsorted") || a.localeCompare(b))];
  $("nav").replaceChildren(...names.map((name) => {
    const b = el("button", `${name} (${name === "All" ? all.length : all.filter((i) => i.genre === name).length})`);
    b.className = name === genre ? "on" : "";
    b.onclick = () => { genre = name; draw(); };
    return b;
  }));
  $("#status").textContent = `${shown.length} releases${note ? " · " + note : ""}`;
  $("main").replaceChildren(...shown.map((i) => {
    const a = el("a"); a.href = i.link; a.target = "_blank"; a.rel = "noopener";
    const art = el("div", "♪"); art.className = "art";
    const img = el("img"); img.loading = "lazy"; img.alt = ""; img.onerror = () => img.remove(); img.src = i.cover || "";
    art.append(img);
    a.append(art, el("b", i.title), el("span", i.artist), el("span", `${i.type} · ${i.genre}`));
    return a;
  }));
}

async function load() {
  const day = $("#day").value, id = ++run;
  if (!day) return;
  items = new Map(); genre = "All";
  draw("Loading…");
  // Use the list collected ahead of time, if there is one.
  try {
    const res = await fetch(`data/${day}.json`, { cache: "no-cache" });
    if (res.ok) {
      const saved = await res.json();
      if (id !== run) return;
      saved.forEach(add);
      draw("");
      return;
    }
  } catch (e) { /* no saved list, so fetch live */ }
  if (id !== run) return;
  const problems = [];
  if (!(await loadDeezer(day, id))) problems.push("Deezer unavailable");
  try { await loadMusicBrainz(day, id); }
  catch (e) { problems.push("MusicBrainz unavailable, press Refresh"); }
  if (id === run) draw(problems.join(" · "));
}

const now = new Date();
$("#day").value = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
$("#day").onchange = load;
$("#refresh").onclick = load;
$("#search").oninput = () => draw();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
load();
