import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "tools/check_catalog.py"


class CatalogTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "site"
        (self.root / "Play").mkdir(parents=True)
        (self.root / "Play/index.html").touch()
        (self.root / "猫.html").touch()
        self.workflow = self.root / ".github/workflows/deploy.yml"
        self.workflow.parent.mkdir(parents=True)
        self.workflow.write_text("run: |\n  cp ./*.html _site/\n  cp -R Play _site/\n")
        self.games = [
            dict(id="play", title="A & B", entry="Play/", author="Creator",
                 source="https://example.invalid/", rights="Unknown", dependencies=["Network"]),
            dict(id="cat", title="Cat", entry="猫.html", author=None, source=None,
                 rights="Unknown", dependencies=[]),
        ]
        self.save()
        (self.root / "index.html").write_text(
            '<article><h2>A &amp; B</h2><a class="play" href="./Play/">Open</a>'
            '<a href="https://example.invalid/">Credits</a></article>'
            '<article><h2>Cat</h2><a href="./猫.html" class="button play">Open</a></article>',
            encoding="utf-8")
        (self.root / "README.md").write_text(
            "[Cat](./猫.html)\n[A & B](./Play/)\n[Docs](./README.md)", encoding="utf-8")

    def save(self):
        (self.root / "catalog.json").write_text(json.dumps({"games": self.games}))

    def run_check(self, failure=None):
        proc = subprocess.run([sys.executable, "-B", str(SCRIPT)], cwd=self.root,
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, int(failure is not None), proc.stderr)
        self.assertNotIn("Traceback", proc.stderr)
        if failure is None:
            self.assertIn("2 games", proc.stdout)
        else:
            self.assertIn(failure, proc.stderr)

    def test_valid_collection(self):
        self.run_check()

    def test_missing_or_invalid_metadata(self):
        game = self.games[0]
        for key, bad in (("id", "猫"), ("author", ""), ("source", "relative/path"),
                         ("rights", " "), ("dependencies", [None])):
            with self.subTest(field=key):
                old = game.pop(key)
                self.save()
                self.run_check(key)
                game[key] = bad
                self.save()
                self.run_check(key)
                game[key] = old

    def test_duplicate_fields(self):
        for key in ("id", "entry", "title"):
            with self.subTest(field=key):
                old = self.games[1][key]
                self.games[1][key] = self.games[0][key]
                self.save()
                self.run_check(f"duplicate {key}")
                self.games[1][key] = old

    def test_lobby_title_mismatch(self):
        self.games[0]["title"] = "New title"
        self.save()
        self.run_check("index.html")

    def test_missing_play_link(self):
        page = self.root / "index.html"
        page.write_text(page.read_text(encoding="utf-8").replace("button play", "button"),
                        encoding="utf-8")
        self.run_check("one play link")

    def test_ambiguous_link_attributes(self):
        page = self.root / "index.html"
        original = page.read_text(encoding="utf-8")
        for key in ("href", "class"):
            with self.subTest(key=key):
                marker = '<a class="play"'
                page.write_text(original.replace(marker, f'<a {key}="other" class="play"'),
                                encoding="utf-8")
                self.run_check(f"duplicate {key}")

    def test_duplicate_and_missing_readme_entry(self):
        (self.root / "README.md").write_text("[A & B](./Play/)\n[A & B](./Play/)")
        self.run_check("README.md")

    def test_deploy_directories_and_html(self):
        original = self.workflow.read_text()
        for copies in ("cp -R Play _site/", "cp ./*.html _site/",
                       original.replace("Play", "play"), original.replace("Play", "Play Extra")):
            with self.subTest(copies=copies):
                self.workflow.write_text(copies)
                self.run_check("deploy.yml")

    def test_does_not_run_commands(self):
        self.workflow.write_text(self.workflow.read_text() + "  touch SHOULD_NOT_EXIST\n")
        self.run_check()
        self.assertFalse((self.root / "SHOULD_NOT_EXIST").exists())

    def test_entry_case_mismatch_and_missing_index(self):
        self.games[0]["entry"] = "play/"
        self.save()
        self.run_check("wrong case")
        self.games[0]["entry"] = "Play/"
        self.save()
        (self.root / "Play/index.html").unlink()
        self.run_check("Play/index.html")

    def test_unsafe_and_noncanonical_entries(self):
        for entry in ("../escape.html", "/Play/", "%2e%2e/", r"..\escape.html", "index.html"):
            with self.subTest(entry=entry):
                self.games[0]["entry"] = entry
                self.save()
                self.run_check("top-level")

    def test_symlinked_directory(self):
        (self.root / "Alias").symlink_to(self.root.parent, target_is_directory=True)
        self.games[0]["entry"] = "Alias/"
        self.save()
        self.run_check("Symlinks")

    def test_symlinked_config(self):
        catalog = self.root / "catalog.json"
        catalog.rename(self.root.parent / "outside")
        catalog.symlink_to(self.root.parent / "outside")
        self.run_check("Symlinks")


if __name__ == "__main__":
    unittest.main()
