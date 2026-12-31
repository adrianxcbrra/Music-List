"""Collect today's and yesterday's releases and save them for the app."""
import html
import json
import os
import pathlib
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import music_page as page
import new_music

new_music.USER_AGENT = f"DailyMusicList/1.0 (https://github.com/{os.environ.get('GITHUB_REPOSITORY', 'local')})"
DATA = pathlib.Path("data")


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


def collect(day, youtube=True):
    try:
        releases = new_music.fetch_all(day)
    except SystemExit as error:
        # Carry on with Deezer; the next run will try MusicBrainz again.
        print(f"::warning::{error}")
        releases = []
    ids = sorted({c["artist"]["id"] for r in releases if r.get("date") == day
                  for c in r.get("artist-credit", []) if "artist" in c})
    items = page.build_items(releases, day, page.fetch_artist_tags(ids))
    items = page.merge(items, page.fetch_deezer(day))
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
        path.write_text(json.dumps(items), encoding="utf-8")
        print(f"{day}: {len(items)} releases")
    # Fill in a few missing past days each run, until the month is covered.
    # No YouTube here, to stay within its daily search limit.
    past = [today - timedelta(days=n) for n in range(2, 30)]
    for day in [d for d in past if not (DATA / f"{d}.json").exists()][:4]:
        items = collect(day.isoformat(), youtube=False)
        if items:
            (DATA / f"{day}.json").write_text(json.dumps(items), encoding="utf-8")
            print(f"{day}: {len(items)} releases (backfill)")
    cutoff = (today - timedelta(days=29)).isoformat()
    for old in DATA.glob("*.json"):
        if old.stem < cutoff:
            old.unlink()


if __name__ == "__main__":
    main()
