"""Build the versioned English occupation catalog from public ESCO and O*NET data.

Only this maintenance command uses the network. The application reads the
resulting JSON locally. Python's standard library handles the CSV and ZIP.
"""

import argparse
import concurrent.futures
import csv
import gzip
import io
import json
import pathlib
import re
import time
import urllib.parse
import urllib.request
import zipfile

ESCO_VERSION = "v1.2.1"
ONET_VERSION = "31.1"
ESCO_URL = "https://ec.europa.eu/esco/api/resource/occupation"
ONET_URL = (
    "https://www.onetcenter.org/dl_files/database/"
    f"db_{ONET_VERSION.replace('.', '_')}_text.zip"
)
OUTPUT = pathlib.Path(__file__).resolve().parents[1] / "assets/headline/occupations.json"


def request(url):
    for attempt in range(3):
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "Accept-Encoding": "gzip",
                    "User-Agent": "RoleFit occupation catalog",
                },
            )
            with urllib.request.urlopen(req, timeout=120) as response:
                content = response.read()
                if response.headers.get("Content-Encoding") == "gzip":
                    return gzip.decompress(content)
                return content
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2**attempt)


def write_atomic(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(content)
    temporary.replace(path)


def esco_row(row):
    uri = row["uri"]
    code = row["code"]
    description = row.get("description", {}).get("en", {}).get("literal", "")
    links = row.get("_links", {})
    regulation = links.get("regulatedProfessionNote", {}).get("uri", "")
    regulated = regulation.endswith("/regulated")
    # Essential skills are reference context only. The application evaluates
    # actual work statements before accepting an occupational claim.
    tasks = [
        skill["title"]
        for skill in links.get("hasEssentialSkill", [])
        if skill.get("title")
    ]
    prefix = "esco:" if "/occupation/" in uri else "isco:"
    return {
        "id": prefix + uri.rsplit("/", 1)[-1],
        "code": code,
        "title": row["title"],
        "aliases": sorted(set(row.get("alternativeLabel", {}).get("en", []))),
        "description": " ".join(description.split()),
        "tasks": list(dict.fromkeys(tasks)),
        **({"regulated": True} if regulated else {}),
    }


def esco_catalog(cache):
    page_size = 100

    def valid_page(result, page_number):
        return len(result["rows"]) == min(
            page_size, result["total"] - page_number * page_size
        )

    def page(page_number):
        path = cache / f"esco-{ESCO_VERSION}-{page_number}.json"
        if path.exists():
            try:
                result = json.loads(path.read_text(encoding="utf-8"))
                if valid_page(result, page_number):
                    return result
            except (OSError, ValueError, KeyError, TypeError):
                pass
        # ESCO's offset parameter is the page number, rather than a row offset.
        parameters = urllib.parse.urlencode(
            {
                "isInScheme": "http://data.europa.eu/esco/concept-scheme/occupations",
                "language": "en",
                "selectedVersion": ESCO_VERSION,
                "limit": page_size,
                "offset": page_number,
            }
        )
        data = json.loads(request(ESCO_URL + "?" + parameters))
        result = {
            "total": data["total"],
            "rows": [esco_row(row) for row in data["_embedded"].values()],
        }
        if not valid_page(result, page_number):
            raise ValueError(f"Incomplete ESCO page {page_number}")
        write_atomic(path, json.dumps(result, ensure_ascii=False).encode("utf-8"))
        print(f"ESCO page {page_number}: {len(result['rows'])} entries", flush=True)
        return result

    first = page(0)
    page_count = (first["total"] + page_size - 1) // page_size
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        pages = list(executor.map(page, range(1, page_count)))
    rows = first["rows"] + [row for result in pages for row in result["rows"]]
    if len({row["id"] for row in rows}) != first["total"]:
        raise ValueError("ESCO response pages contain duplicates or missing concepts")
    occupations = [row for row in rows if row["id"].startswith("esco:")]
    groups = [
        row
        for row in rows
        if row["id"].startswith("isco:") and re.fullmatch(r"\d{4}", row["code"])
    ]
    if len(occupations) != 3039 or len(groups) != 436:
        raise ValueError(
            f"Expected ESCO {ESCO_VERSION} coverage of 3039 occupations and 436 "
            f"ISCO unit groups, found {len(occupations)} and {len(groups)}"
        )
    return occupations + groups


def onet_catalog(path):
    if not path.exists():
        write_atomic(path, request(ONET_URL))
    with zipfile.ZipFile(path) as archive:
        def table(name):
            member = next(
                item for item in archive.namelist() if item.endswith(f"/{name}.txt")
            )
            with io.TextIOWrapper(archive.open(member), encoding="utf-8-sig") as text:
                return list(csv.DictReader(text, delimiter="\t"))

        rows = {
            row["O*NET-SOC Code"]: {
                "id": "onet:" + row["O*NET-SOC Code"],
                "code": row["O*NET-SOC Code"],
                "title": row["Title"],
                "description": row["Description"],
                "aliases": [],
                "tasks": [],
            }
            for row in table("Occupation Data")
        }
        if len(rows) != 1016:
            raise ValueError(f"Expected 1016 O*NET {ONET_VERSION} occupations")
        for row in table("Job Titles"):
            entry = rows.get(row["O*NET-SOC Code"])
            if entry:
                entry["aliases"].extend(
                    title for title in (row["Job Title"], row["Short Title"]) if title
                )
        for row in table("Task Statements"):
            entry = rows.get(row["O*NET-SOC Code"])
            if entry and row["Task Type"] in ("Core", "n/a"):
                entry["tasks"].append(row["Task"])
        for entry in rows.values():
            entry["aliases"] = sorted(set(entry["aliases"]))
            entry["tasks"] = list(dict.fromkeys(entry["tasks"]))
        return list(rows.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cache", type=pathlib.Path, default=OUTPUT.parents[2] / ".dev/occupation-import"
    )
    parser.add_argument("--onet-zip", type=pathlib.Path)
    parser.add_argument("--output", type=pathlib.Path, default=OUTPUT)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    esco = esco_catalog(args.cache)
    onet = onet_catalog(args.onet_zip or args.cache / f"onet-{ONET_VERSION}.zip")
    data = sorted(esco + onet, key=lambda row: row["id"])
    # Each entry has its own line for readable version-control diffs.
    entries = ",\n".join(
        json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in data
    )
    write_atomic(args.output, f"[\n{entries}\n]\n".encode("utf-8"))
    print(
        f"Saved {len(esco)} ESCO/ISCO concepts and {len(onet)} O*NET occupations "
        f"to {args.output}"
    )


if __name__ == "__main__":
    main()
