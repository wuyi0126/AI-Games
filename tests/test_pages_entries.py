"""Contracts visible in the entry-only catalog checkout. No network or game boot."""

from html.parser import HTMLParser
from pathlib import Path
import unittest
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]


class Entry(HTMLParser):
    def __init__(self, name):
        super().__init__()
        self.tags = []
        self.feed((ROOT / name / 'index.html').read_text(encoding='utf-8'))
        self.close()

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    def by_id(self, name):
        result, = [(tag, attrs) for tag, attrs in self.tags if attrs.get('id') == name]
        return result


class PagesEntryTests(unittest.TestCase):
    def test_local_scores_need_no_identity_or_submission(self):
        entry = Entry('starry-nightrider')
        self.assertEqual(entry.by_id('board-list')[0], 'ol')
        self.assertEqual(entry.by_id('board-msg')[1].get('role'), 'status')
        for name in ('open-board', 'board-back', 'board-again', 'finish-yes', 'finish-no'):
            tag, attrs = entry.by_id(name)
            self.assertEqual((tag, attrs.get('type')), ('button', 'button'))
        for tag, attrs in entry.tags:
            self.assertNotIn(attrs.get('id'), ('board-handle', 'board-post', 'board-form'))
            self.assertNotEqual(attrs.get('name'), 'handle')
            self.assertNotIn('/api/leaderboard', attrs.get('action', ''))

    def test_room_links_do_not_forward_the_invitation_as_referrer(self):
        tags = Entry('cozy-bakery').tags
        policies = [i for i, (tag, attrs) in enumerate(tags) if tag == 'meta'
                    and attrs.get('name') == 'referrer' and attrs.get('content') == 'no-referrer']
        self.assertEqual(len(policies), 1)
        for position, (_, attrs) in enumerate(tags):
            if 'src' in attrs or attrs.get('rel') in ('preload', 'stylesheet', 'modulepreload'):
                self.assertLess(policies[0], position)

    def test_entries_load_local_versioned_modules_without_api_preloads(self):
        for game in ('starry-nightrider', 'cozy-bakery'):
            with self.subTest(game=game):
                tags = Entry(game).tags
                module, = [a['src'] for tag, a in tags if tag == 'script'
                           and a.get('type') == 'module' and 'src' in a]
                url = urlsplit(module)
                self.assertFalse(url.scheme or url.netloc or url.fragment)
                self.assertTrue(url.path.startswith('/AI-Games/' + game + '/assets/'))
                self.assertRegex(url.query, r'^v=[a-zA-Z0-9._-]+$')
                for _, attrs in tags:
                    for field in ('href', 'src', 'action'):
                        self.assertNotIn(urlsplit(attrs.get(field) or '').path,
                                         ('/api/leaderboard', '/api/presence', '/api/ice'))


if __name__ == '__main__':
    unittest.main()
