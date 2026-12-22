import hashlib, os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_site as ms

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PIN = 'favicon-32.png'

def real(name):
    return open(os.path.join(ROOT, 'site', name), 'rb').read()

def binary_problems(items):
    return [p for p in ms.leak_check(items, False) if 'allowlist' in p or 'pinned' in p]

class BrandPins(unittest.TestCase):
    def test_pinned_file_passes(self):
        self.assertEqual(binary_problems({PIN: real(PIN)}), [])

    def test_all_pins_match_site_files(self):
        self.assertEqual(len(ms.BRAND_PINNED), 7)
        for n, h in ms.BRAND_PINNED.items():
            self.assertEqual(hashlib.sha256(real(n)).hexdigest(), h, n)

    def test_same_name_different_bytes_fails(self):
        self.assertTrue(any('pinned SHA-256' in p for p in binary_problems({PIN: real(PIN) + b'x'})))

    def test_unlisted_png_fails(self):
        self.assertTrue(any('allowlist' in p for p in binary_problems({'other.png': real(PIN)})))

    def test_pinned_bytes_at_unlisted_path_fails(self):
        self.assertTrue(any('allowlist' in p for p in binary_problems({'sub/' + PIN: real(PIN)})))

class PageMeta(unittest.TestCase):
    def test_og_and_twitter_allowed(self):
        h = '<meta property="og:image" content="a.png"><meta name="twitter:card" content="summary_large_image">'
        self.assertEqual(ms.page_meta_problems('index.html', h), [])

    def test_canonical_rejected(self):
        self.assertTrue(ms.page_meta_problems('index.html', '<link rel="canonical" href="https://x">'))

class ReferenceWalk(unittest.TestCase):
    def test_export_staging_is_not_a_reference(self):
        import tempfile
        old = ms.ROOT
        with tempfile.TemporaryDirectory() as r:
            for rel, data in (('_out/export/public/a.js', b'staged copy'), ('_out/data/t.json', b'rom derived'), ('_rom/x.nds', b'rom')):
                f = os.path.join(r, rel); os.makedirs(os.path.dirname(f), exist_ok=True); open(f, 'wb').write(data)
            ms.ROOT = r
            try: hashes = ms.load_reference_hashes()[0]
            finally: ms.ROOT = old
        have = set(hashes.values())
        self.assertNotIn(os.path.join('_out', 'export', 'public', 'a.js'), have)
        self.assertIn(os.path.join('_out', 'data', 't.json'), have); self.assertIn(os.path.join('_rom', 'x.nds'), have)


if __name__ == '__main__':
    unittest.main()
