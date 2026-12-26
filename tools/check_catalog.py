"""Check the AI Games lobby, credits and Pages copy list without running the workflow."""

import json
import re
import sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit


def require(condition, message):
    if not condition:
        raise ValueError(message)


def local_file(root, name):
    """Match each component exactly, including on case-insensitive file systems."""
    path = root
    for part in name.split("/"):
        require(part not in ("", ".", "..") and not re.search(r"[\\:\0]", part),
                f"Unsafe path: {name!r}")
        require(part in {item.name for item in path.iterdir()},
                f"Missing or wrong case: {name!r} (check {part!r})")
        path /= part
        require(not path.is_symlink(), f"Symlinks are not supported: {name!r}")
    require(path.is_file(), f"Expected a file: {name!r}")
    return path


def text(value):
    return isinstance(value, str) and bool(value.strip())


def catalog(root, data):
    games = data.get("games") if isinstance(data, dict) else None
    require(isinstance(games, list) and games, "catalog.json needs a non-empty games array")
    seen = {key: set() for key in ("id", "title", "entry")}
    entries = []
    for i, game in enumerate(games):
        label = f"catalog.json games[{i}]"
        require(isinstance(game, dict), f"{label}: expected an object")
        for key, values in seen.items():
            value = game.get(key)
            require(text(value), f"{label}: missing or blank {key}")
            require(value not in values, f"{label}: duplicate {key} {value!r}")
            values.add(value)
        require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", game["id"]),
                f"{label}: invalid ASCII id")
        for key in ("author", "source"):
            require(key in game and (game[key] is None or text(game[key])),
                    f"{label}: {key} must be a non-empty string or null")
        if game["source"] is not None:
            url = urlsplit(game["source"])
            require(url.scheme in ("http", "https") and url.hostname
                    and not re.search(r"\s", game["source"]), f"{label}: invalid source URL")
        require(text(game.get("rights")), f"{label}: missing rights evidence")
        deps = game.get("dependencies")
        require(isinstance(deps, list) and all(map(text, deps)),
                f"{label}: dependencies must be an array of non-empty strings")
        entry = game["entry"]
        # The workflow copies root *.html files and one directory per other game.
        require(re.fullmatch(r"[\w-][\w.-]*(?:/|\.html)", entry) and entry != "index.html",
                f"{label}: expected a top-level game.html or game/ entry, got {entry!r}")
        local_file(root, entry + ("index.html" if entry.endswith("/") else ""))
        entries.append((game["title"], "./" + entry))
    return entries


class Lobby(HTMLParser):
    """Read each article's title and play link, ignoring author links."""

    def __init__(self):
        super().__init__()
        self.entries = []
        self.title = None
        self.heading = False

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            names = [key for key, _ in attrs]
            for key in ("href", "class"):
                require(names.count(key) <= 1, f"index.html: duplicate {key} on link")
        attrs = dict(attrs)
        if tag == "article":
            require(self.title is None, "index.html: nested articles")
            self.title, self.links, self.headings = [], [], 0
        elif tag == "h2" and self.title is not None:
            self.headings += 1
            self.heading = True
        elif tag == "a" and "play" in (attrs.get("class") or "").split():
            require(self.title is not None, "index.html: play link outside an article")
            self.links.append(attrs.get("href") or "")
        elif tag == "base" and "href" in attrs:
            raise ValueError("index.html: base href changes relative play links")

    def handle_data(self, data):
        if self.heading:
            self.title.append(data)

    def handle_endtag(self, tag):
        if tag == "h2":
            self.heading = False
        elif tag == "article":
            require(self.title is not None and self.headings == len(self.links) == 1
                    and not self.heading, "index.html: each article needs one h2 and one play link")
            self.entries.append(("".join(self.title).strip(), self.links[0]))
            self.title = None


def compare(name, expected, actual):
    expected, actual = Counter(expected), Counter(actual)
    require(expected == actual, f"{name}: missing {list((expected - actual).elements())!r}, "
            f"extra or duplicate {list((actual - expected).elements())!r}")


def check(root):
    def read(name):
        return local_file(root, name).read_text(encoding="utf-8-sig")

    entries = catalog(root, json.loads(read("catalog.json")))
    lobby = Lobby()
    lobby.feed(read("index.html"))
    lobby.close()
    require(lobby.title is None, "index.html: unclosed article")
    compare("index.html", entries, lobby.entries)

    # Other relative links in the README point to docs, licenses and workflows.
    links = re.findall(r"(?<!!)\[([^\]\n]+)\]\((\./[^()\s]+(?:/|\.html))\)", read("README.md"))
    compare("README.md", entries, links)

    # Only accept the literal copy commands used by this repository.
    workflow = read(".github/workflows/deploy.yml")
    copies = [line.split() for line in workflow.splitlines() if line.split()[:1] == ["cp"]]
    require(copies.count(["cp", "./*.html", "_site/"]) == 1,
            "deploy.yml: expected one 'cp ./*.html _site/'")
    directories = []
    for command in copies:
        if command == ["cp", "./*.html", "_site/"]:
            continue
        require(command[:2] == ["cp", "-R"] and command[-1] == "_site/" and len(command) >= 4,
                f"deploy.yml: unsupported copy command {command!r}")
        directories.extend(command[2:-1])
    compare("deploy.yml", [href[2:-1] for _, href in entries if href.endswith("/")], directories)
    return len(entries)


def main():
    try:
        count = check(Path.cwd())
    except (OSError, ValueError, NotImplementedError, AssertionError) as exc:
        print(f"Catalog check failed: {exc}", file=sys.stderr)
        return 1
    print(f"Catalog OK: {count} games match the lobby, README, files and deployment list.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
