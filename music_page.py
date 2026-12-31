"""Make a genre-sorted web page of one day's new music.

Keep this file in the same folder as new_music.py, then run:
    python music_page.py              # today
    python music_page.py 2026-12-25   # a specific day
"""
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request
import webbrowser
from datetime import date

import new_music

# Checked in order, so the more specific families come first.
GENRES = {
    "Metal": ["metal", "grindcore", "deathcore"],
    "Punk & Hardcore": ["punk", "hardcore", "emo"],
    "Hip-Hop & Rap": ["hip hop", "hip-hop", "rap", "trap", "drill"],
    "R&B & Soul": ["r&b", "rnb", "soul", "funk"],
    "Jazz": ["jazz", "swing", "bebop"],
    "Blues": ["blues"],
    "Country & Folk": ["country", "folk", "americana", "bluegrass", "singer-songwriter"],
    "Classical": ["classical", "opera", "baroque", "orchestral", "choral"],
    "Reggae": ["reggae", "dub", "dancehall", "ska"],
    "Latin": ["latin", "salsa", "reggaeton", "bachata", "cumbia", "bossa nova"],
    "Electronic": ["electronic", "electro", "house", "techno", "trance", "ambient",
                   "drum and bass", "dubstep", "edm", "synthwave"],
    "Rock": ["rock", "shoegaze", "grunge"],
    "Pop": ["pop"],
    "Soundtrack": ["soundtrack", "score"],
}


def classify(tags):
    """Pick the broad genre that the most-voted tags point to."""
    scores = {}
    for tag in tags:
        words = f" {tag.get('name', '').lower().replace('-', ' ')} "
        for genre, keys in GENRES.items():
            if any(f" {key.replace('-', ' ')} " in words for key in keys):
                scores[genre] = scores.get(genre, 0) + max(tag.get("count", 1), 1)
                break
    return max(scores, key=scores.get) if scores else "Unsorted"


def fetch_artist_tags(ids):
    """Look up genre tags for many artists at once (50 per request)."""
    tags = {}
    for start in range(0, len(ids), 50):
        query = " OR ".join(f"arid:{i}" for i in ids[start:start + 50])
        params = urllib.parse.urlencode({"query": query, "fmt": "json", "limit": 100})
        request = urllib.request.Request(
            f"https://musicbrainz.org/ws/2/artist?{params}",
            headers={"User-Agent": new_music.USER_AGENT},
        )
        time.sleep(1.1)
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                for artist in json.load(response).get("artists", []):
                    tags[artist["id"]] = artist.get("tags", [])
        except (OSError, ValueError) as error:
            print(f"Skipped some genres ({error})")
    return tags


def build_items(releases, day, artist_tags):
    credits, groups = {}, {}
    for release in releases:
        group_id = release.get("release-group", {}).get("id") or release["id"]
        link = f"https://musicbrainz.org/release/{release['id']}"
        credits[link] = [c["artist"]["id"] for c in release.get("artist-credit", []) if "artist" in c]
        groups[link] = group_id

    items = []
    for row in new_music.to_rows(releases, day):
        tags = [t for i in credits[row["link"]] for t in artist_tags.get(i, [])]
        row["genre"] = classify(tags)
        if tags:
            row["style"] = max(tags, key=lambda t: t.get("count", 0))["name"].lower()
        row["cover"] = f"https://coverartarchive.org/release-group/{groups[row['link']]}/front-250"
        items.append(row)
    return items


def deezer_get(path):
    request = urllib.request.Request(
        f"https://api.deezer.com/{path}", headers={"User-Agent": new_music.USER_AGENT})
    time.sleep(0.2)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response).get("data", [])
    except (OSError, ValueError) as error:
        print(f"Deezer request skipped ({error})")
        return []


def fetch_deezer(day):
    """Deezer's editors' new releases, genre by genre, for one day."""
    found = {}
    genres = deezer_get("genre")
    # Specific genres first; 0 is the catch-all "All" list.
    genres = [g for g in genres if g["id"] != 0] + [{"id": 0, "name": "Unsorted"}]
    for genre in genres:
        for album in deezer_get(f"editorial/{genre['id']}/releases?limit=100"):
            if album.get("release_date") != day or album["id"] in found:
                continue
            family = classify([{"name": genre["name"]}])
            found[album["id"]] = {
                "artist": album.get("artist", {}).get("name", ""),
                "title": album.get("title", ""),
                "type": album.get("record_type", "album").title(),
                "link": album.get("link", ""),
                "genre": genre["name"] if family == "Unsorted" else family,
                "cover": album.get("cover_medium", ""),
            }
    return list(found.values())


def merge(items, extra):
    """Add releases not already listed, and use Deezer to fill missing genres."""
    def key(item):
        return tuple("".join(ch for ch in item[f].casefold() if ch.isalnum()) or item[f]
                     for f in ("artist", "title"))

    seen = {key(item): item for item in items}
    for item in extra:
        match = seen.get(key(item))
        if match is None:
            seen[key(item)] = item
        elif match["genre"] == "Unsorted":
            match["genre"] = item["genre"]
    return sorted(seen.values(), key=lambda i: (i["artist"].lower(), i["title"].lower()))


PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>New Music __DAY__</title>
<style>
body{margin:0;padding:24px;background:#101014;color:#f2f2f5;font-family:system-ui,sans-serif}
h1{margin:0 0 4px} p{color:#9a9aa6;margin:0}
input{width:100%;box-sizing:border-box;margin:16px 0;padding:12px 16px;border-radius:10px;border:0;background:#1d1d24;color:inherit;font-size:16px}
nav{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:20px}
button{border:0;border-radius:99px;padding:8px 14px;background:#1d1d24;color:inherit;cursor:pointer}
button.on{background:#8b7cff;color:#101014;font-weight:600}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:18px}
a{color:inherit;text-decoration:none;min-width:0}
.art{aspect-ratio:1;border-radius:12px;background:linear-gradient(135deg,#2b2745,#1b3a44);overflow:hidden;display:grid;place-items:center;font-size:48px;position:relative}
.art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
b,span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
b{margin-top:8px} span{color:#9a9aa6;font-size:13px}
</style></head><body>
<h1>New Music</h1><p id="count"></p>
<input id="search" placeholder="Search artist or title">
<nav></nav><main></main>
<script>
const items = __DATA__;
let genre = "All";
const el = (tag, text) => { const n = document.createElement(tag); if (text) n.textContent = text; return n; };
const nav = document.querySelector("nav"), main = document.querySelector("main");
const search = document.getElementById("search");
const names = ["All", ...[...new Set(items.map(i => i.genre))].sort((a, b) => (a === "Unsorted") - (b === "Unsorted") || a.localeCompare(b))];
for (const name of names) {
  const n = name === "All" ? items.length : items.filter(i => i.genre === name).length;
  const b = el("button", `${name} (${n})`);
  b.onclick = () => { genre = name; draw(); };
  b.dataset.genre = name;
  nav.append(b);
}
function draw() {
  const q = search.value.toLowerCase();
  const shown = items.filter(i => (genre === "All" || i.genre === genre) && (i.artist + " " + i.title).toLowerCase().includes(q));
  for (const b of nav.children) b.className = b.dataset.genre === genre ? "on" : "";
  document.getElementById("count").textContent = `__DAY__ · ${shown.length} releases`;
  main.replaceChildren(...shown.map(i => {
    const a = el("a"); a.href = i.link; a.target = "_blank";
    const art = el("div", "\\u266a"); art.className = "art";
    const img = el("img"); img.loading = "lazy"; img.alt = ""; img.onerror = () => img.remove(); img.src = i.cover;
    art.append(img);
    a.append(art, el("b", i.title), el("span", i.artist), el("span", `${i.type} · ${i.genre}`));
    return a;
  }));
}
search.oninput = draw;
draw();
</script></body></html>
"""


def render(items, day):
    data = json.dumps(items).replace("<", "\\u003c")
    return PAGE.replace("__DAY__", day).replace("__DATA__", data)


def main():
    day = sys.argv[1] if len(sys.argv) > 1 else date.today().isoformat()
    try:
        date.fromisoformat(day)
    except ValueError:
        sys.exit("Use the date format YYYY-MM-DD.")

    print("Fetching releases...")
    releases = new_music.fetch_all(day)
    ids = sorted({c["artist"]["id"] for r in releases if r.get("date") == day
                  for c in r.get("artist-credit", []) if "artist" in c})
    print(f"Looking up genres for {len(ids)} artists...")
    items = build_items(releases, day, fetch_artist_tags(ids))
    print("Checking Deezer...")
    items = merge(items, fetch_deezer(day))

    path = pathlib.Path(f"new_music_{day}.html").resolve()
    path.write_text(render(items, day), encoding="utf-8")
    print(f"Saved {len(items)} releases to {path.name}")
    webbrowser.open(path.as_uri())


if __name__ == "__main__":
    main()
