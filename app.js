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
const sourceOf = (i) => i.link.includes("youtube.com") ? "YouTube" : i.link.includes("deezer.com") ? "Deezer" : "MusicBrainz";

function fill(id, label, values) {
  const box = $(id), chosen = box.value;
  const list = [...new Set(values)].sort();
  if (chosen && !list.includes(chosen)) list.unshift(chosen);
  box.replaceChildren(new Option(label, ""), ...list.map((v) => new Option(v, v)));
  box.value = chosen;
}

const VERSION = "v3";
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

async function showDetails(i) {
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
  for (const [name, url] of [[`Source: ${sourceOf(i)}`, i.link],
      ["Search Bandcamp", `https://bandcamp.com/search?q=${words}`],
      ["Search YouTube", `https://www.youtube.com/results?search_query=${words}`]]) {
    const a = el("a", name); a.href = url; a.target = "_blank"; a.rel = "noopener";
    links.append(a);
  }
  box.append(info, links);
  if (!box.open) box.showModal();
  box.scrollTop = 0;
  if (video) return;
  info.append(el("p", "Loading tracks…"));
  try {
    if (!details.has(i.link)) details.set(i.link, await fetchDetails(i));
    const d = details.get(i.link);
    const tracks = el("ol");
    for (const [title, length] of d.tracks) tracks.append(el("li", length ? `${title} (${length})` : title));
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
