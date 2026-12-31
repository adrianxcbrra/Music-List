"""List music released on a given day, using the free MusicBrainz database.

Usage:
    python new_music.py              # today
    python new_music.py 2026-12-25   # a specific day
"""
import csv
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date

API = "https://musicbrainz.org/ws/2/release"
# MusicBrainz asks every app to identify itself. Put your email here.
USER_AGENT = "DailyMusicList/1.0 (your-email@example.com)"
PAGE_SIZE = 100


def fetch_page(day, offset):
    params = urllib.parse.urlencode(
        {"query": f"date:{day}", "fmt": "json", "limit": PAGE_SIZE, "offset": offset}
    )
    request = urllib.request.Request(f"{API}?{params}", headers={"User-Agent": USER_AGENT})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError) as error:
            print(f"Request failed ({error}), retrying...")
            time.sleep(5 * (attempt + 1))
    sys.exit("MusicBrainz could not be reached. Try again later.")


def fetch_all(day):
    releases, offset = [], 0
    while True:
        data = fetch_page(day, offset)
        page = data.get("releases", [])
        releases.extend(page)
        offset += PAGE_SIZE
        if not page or offset >= data.get("count", 0):
            return releases
        time.sleep(1.1)  # limit is about one request per second


def to_rows(releases, day):
    """Keep exact date matches and merge different editions of the same album."""
    rows = {}
    for release in releases:
        if release.get("date") != day:
            continue
        group = release.get("release-group", {})
        key = group.get("id") or release["id"]
        artist = "".join(
            credit.get("name", "") + credit.get("joinphrase", "")
            for credit in release.get("artist-credit", [])
        )
        rows[key] = {
            "artist": artist,
            "title": release.get("title", ""),
            "type": group.get("primary-type", "Unknown"),
            "extra": group.get("secondary-types", []),
            "link": f"https://musicbrainz.org/release/{release['id']}",
        }
    return sorted(rows.values(), key=lambda r: (r["artist"].lower(), r["title"].lower()))


def main():
    day = sys.argv[1] if len(sys.argv) > 1 else date.today().isoformat()
    try:
        date.fromisoformat(day)
    except ValueError:
        sys.exit("Use the date format YYYY-MM-DD.")

    rows = to_rows(fetch_all(day), day)
    filename = f"new_music_{day}.csv"
    with open(filename, "w", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(file, fieldnames=["artist", "title", "type", "link"])
        writer.writeheader()
        writer.writerows(rows)
    print(f"Saved {len(rows)} releases to {filename}")


if __name__ == "__main__":
    main()
