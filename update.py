"""Collect today's and yesterday's releases and save them for the app."""
import json
import os
import pathlib
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import music_page as page
import new_music

new_music.USER_AGENT = f"DailyMusicList/1.0 (https://github.com/{os.environ.get('GITHUB_REPOSITORY', 'local')})"
DATA = pathlib.Path("data")


def collect(day):
    try:
        releases = new_music.fetch_all(day)
    except SystemExit as error:
        # Carry on with Deezer; the next run will try MusicBrainz again.
        print(f"::warning::{error}")
        releases = []
    ids = sorted({c["artist"]["id"] for r in releases if r.get("date") == day
                  for c in r.get("artist-credit", []) if "artist" in c})
    items = page.build_items(releases, day, page.fetch_artist_tags(ids))
    return page.merge(items, page.fetch_deezer(day))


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
    cutoff = (today - timedelta(days=30)).isoformat()
    for old in DATA.glob("*.json"):
        if old.stem < cutoff:
            old.unlink()


if __name__ == "__main__":
    main()
