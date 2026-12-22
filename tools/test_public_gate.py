#!/usr/bin/env python3
"""Canary tests for the public CI gate (tools/public_gate/). Synthetic key, fake names, throw-away repo: no ROM needed, so they also run in the public CI."""
import os, subprocess, sys, tempfile, unittest, shutil
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, 'public_gate'))
import keyed

KEY = 'unit-test-key'
DOC = keyed.build(KEY, ['Zorblax Gate', 'Quibbleframe', "Wumpus' Bite"], ['sample-person'])

class T(unittest.TestCase):
    def sc(self, key=KEY): return keyed.KeyedScanner(key, DOC, ['Fire Blast'])
    def hit(self, text): return [h[1] for h in self.sc().scan(text, 'f')]
    def test_forms(self):
        for t in ('// Zorblax Gate 47', 'zorblax-gate', 'ZorblaxGate', 'ZORBLAX_GATE', '"zorblax gate"', 'x Zorblax\n Gate', 'Quibbleframe is here', "Wumpus' Bite"):
            self.assertTrue(self.hit(t), t)
    def test_clean(self):
        for t in ('quibbleframes', 'myQuibbleframeThing', 'toggleZorblaxGate', 'Zorblax and the Gate', 'quibbleframe', 'plain text about gates', 'Fire Blast'):
            self.assertFalse(self.hit(t), t)
    def test_personal(self):
        self.assertTrue(self.hit('by Sample-Person here'))
        self.assertFalse(self.hit("'sample' + 'person'")); self.assertFalse(self.hit('sample + person'))
    def test_findings_never_carry_the_term(self):
        for lab, cat, d in self.sc().scan('Zorblax Gate and sample-person', 'f'): self.assertNotIn('orblax', lab + cat + d); self.assertEqual(len(d), 8)
    def test_wrong_key_refuses(self):
        with self.assertRaises(ValueError): self.sc('another-key')
        with self.assertRaises(ValueError): keyed.KeyedScanner('', DOC)
    def test_allow_phrase_masked(self):
        doc = keyed.build(KEY, ['Fire Blast Zorblax']); self.assertTrue(keyed.KeyedScanner(KEY, doc).scan('Fire Blast Zorblax', 'f'))
        self.assertFalse(keyed.KeyedScanner(KEY, doc, ['Fire Blast']).scan('Fire Blast Zorblax', 'f'))   # the allowlisted phrase is blanked first, as in the real scanner
    def test_mutation_digest_removed(self):
        doc = dict(DOC); doc['multi'] = []; sc = keyed.KeyedScanner(KEY, doc); self.assertEqual([h for h in sc.scan('Zorblax Gate', 'f') if 'identifier' in h[1]], [])
    def test_run_refuses_without_key(self):
        r = subprocess.run([sys.executable, os.path.join(HERE, 'public_gate', 'run.py')], env={'PATH': os.environ['PATH']}, capture_output=True, text=True)
        self.assertEqual(r.returncode, 3); self.assertIn('GATE_KEY', r.stdout)

if __name__ == '__main__': unittest.main()
