"""Collect today's and yesterday's releases and save them for the app."""
import html
import json
import os
import pathlib
import re
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import music_page as page
import new_music

new_music.USER_AGENT = f"DailyMusicList/1.0 (https://github.com/{os.environ.get('GITHUB_REPOSITORY', 'local')})"
DATA = pathlib.Path("data")


JUNK = re.compile(r"\b(ai|type beat|slowed|sped up|reverb|nightcore|karaoke|1 hour|\d+ hours?|"
                  r"playlist|compilation|full mix|lofi mix)\b", re.IGNORECASE)


def plain(name):
    """'Some Band - Topic' and 'SomeBandVEVO' both become 'someband'."""
    name = re.sub(r"( - topic|vevo)$", "", name.casefold())
    return "".join(ch for ch in name if ch.isalnum())


def keep_real(items):
    """Drop YouTube videos that don't look like they come from an artist or label."""
    artists = {plain(i["artist"]) for i in items if i["genre"] != "YouTube"} - {""}

    def real(item):
        if item["genre"] != "YouTube":
            return True
        channel = item["artist"].casefold()
        official = channel.endswith((" - topic", "vevo")) or plain(channel) in artists
        return official and not JUNK.search(item["title"])

    return [i for i in items if real(i)]


def fetch_listenbrainz(day):
    """MusicBrainz's releases for one day, served by its sister site ListenBrainz."""
    params = urllib.parse.urlencode({"release_date": day, "days": 1})
    request = urllib.request.Request(
        f"https://api.listenbrainz.org/1/explore/fresh-releases/?{params}",
        headers={"User-Agent": new_music.USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            data = json.load(response)
    except (OSError, ValueError) as error:
        print(f"::warning::ListenBrainz request failed ({error})")
        return []
    if isinstance(data, dict):
        data = data.get("payload", data).get("releases", [])
    items = []
    for r in data:
        if r.get("release_date") != day:
            continue
        tags = r.get("release_tags") or []
        extra = r.get("release_group_secondary_type")
        item = {
            "artist": r.get("artist_credit_name", ""),
            "title": r.get("release_name", ""),
            "type": r.get("release_group_primary_type") or "Unknown",
            "extra": [extra] if extra else [],
            "link": f"https://musicbrainz.org/release/{r.get('release_mbid')}",
            "cover": f"https://coverartarchive.org/release-group/{r.get('release_group_mbid')}/front-250",
            "genre": page.classify([{"name": t} for t in tags]),
        }
        if tags:
            item["style"] = tags[0].lower()
        items.append(item)
    return items


def fetch_youtube(day):
    """Videos YouTube files under Music that were uploaded on this day."""
    key = os.environ.get("YOUTUBE_API_KEY")
    if not key:
        print("::warning::No YouTube key set, skipping YouTube.")
        return []
    start = datetime.fromisoformat(day).replace(tzinfo=ZoneInfo("America/New_York"))
    params = {
        "part": "snippet", "type": "video", "videoCategoryId": "10", "order": "date",
        "maxResults": 50, "key": key,
        "publishedAfter": start.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "publishedBefore": (start + timedelta(days=1)).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    videos = []
    # 5 pages x 2 days x 8 runs = 80 searches, under the limit of 100 a day.
    for _ in range(5):
        url = "https://www.googleapis.com/youtube/v3/search?" + urllib.parse.urlencode(params)
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                data = json.load(response)
        except (OSError, ValueError) as error:
            print(f"::warning::YouTube request failed ({error})")
            break
        for result in data.get("items", []):
            info = result["snippet"]
            videos.append({
                "artist": html.unescape(info["channelTitle"]),
                "title": html.unescape(info["title"]),
                "type": "Video", "genre": "YouTube",
                "link": "https://www.youtube.com/watch?v=" + result["id"]["videoId"],
                "cover": info["thumbnails"].get("high", {}).get("url", ""),
            })
        if not data.get("nextPageToken"):
            break
        params["pageToken"] = data["nextPageToken"]
    return videos


def search_musicbrainz(day):
    """Backup for when ListenBrainz has nothing."""
    try:
        releases = new_music.fetch_all(day)
    except SystemExit as error:
        print(f"::warning::{error}")
        return []
    ids = sorted({c["artist"]["id"] for r in releases if r.get("date") == day
                  for c in r.get("artist-credit", []) if "artist" in c})
    return page.build_items(releases, day, page.fetch_artist_tags(ids))


def collect(day, youtube=True):
    items = page.merge([], fetch_listenbrainz(day) or search_musicbrainz(day))
    print(f"{day}: {len(items)} from MusicBrainz")
    deezer = page.fetch_deezer(day)
    print(f"{day}: {len(deezer)} from Deezer")
    items = page.merge(items, deezer)
    listed = {(i["artist"].casefold(), i["title"].casefold()) for i in items}
    return items + [v for v in (fetch_youtube(day) if youtube else [])
                    if (v["artist"].casefold(), v["title"].casefold()) not in listed]


def main():
    DATA.mkdir(exist_ok=True)
    today = datetime.now(ZoneInfo("America/New_York")).date()
    for day in (today, today - timedelta(days=1)):
        path = DATA / f"{day}.json"
        items = collect(day.isoformat())
        # Keep releases found on earlier runs (Deezer's lists rotate).
        if path.exists():
            items = page.merge(items, json.loads(path.read_text(encoding="utf-8")))
        items = keep_real(items)  # also cleans lists saved by earlier runs
        path.write_text(json.dumps(items), encoding="utf-8")
        print(f"{day}: {len(items)} releases")
    # Fill in a few missing past days each run, until the month is covered.
    # No YouTube here, to stay within its daily search limit.
    past = [today - timedelta(days=n) for n in range(2, 30)]
    for day in [d for d in past if not (DATA / f"{d}.json").exists()][:4]:
        items = collect(day.isoformat(), youtube=False)
        if items:
            (DATA / f"{day}.json").write_text(json.dumps(keep_real(items)), encoding="utf-8")
            print(f"{day}: {len(items)} releases (backfill)")
    cutoff = (today - timedelta(days=29)).isoformat()
    for old in DATA.glob("*.json"):
        if old.stem < cutoff:
            old.unlink()


if __name__ == "__main__":
    main()
