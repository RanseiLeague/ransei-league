"""Keyed name and personal-term scan for the public repo's CI and pre-push checks (docs/EXPORT_TOOL_DESIGN.md E7 / E8, 4.3).

The public repo cannot hold the list of ROM-only names (that list is itself a leak). It holds HMAC-SHA256 digests of them, keyed with a secret that lives only
in the CI secret `GATE_KEY` and on the dev machine. The digest file alone is useless: the names are ordinary words, so an unkeyed hash would be guessable.

Matching mirrors tools/rom_text_leak_check.mjs closely enough to catch the same things:
  - a single-word name matches a whole token with the same case (4+ characters)
  - a multi-word name matches 2..N consecutive tokens ignoring case and any separator between whole tokens (`Zorblax Gate`, `zorblax-gate`, `zorblax_gate`, `ZorblaxGate`); like the real scanner it never matches inside a longer word
  - phrases from tools/rom_text_leak_allow.txt are blanked first, as the real scanner does
Personal terms (case-insensitive, 3+ characters) use the same windows. A finding carries only the path and the first 8 hex characters of the digest, never the term.
"""
from __future__ import annotations
import hashlib, hmac, json, re

TOK = re.compile(r'[^\W_]+', re.U)
MAXN_DEFAULT = 5
GAP_NAME = re.compile(r"^[\s_\-'\u2019.]*$")   # what the real scanner allows between the words of a name
GAP_PERS = re.compile(r'^[\s_.\-]*$')       # personal terms: no quotes or operators in between (so a split string literal is not a hit)

def _mac(key):
    return hmac.new(key.encode('utf8'), digestmod=hashlib.sha256)

def digest(key, kind, s):
    h = _mac(key); h.update((kind + '|' + s).encode('utf8')); return h.hexdigest()[:32]

def build(key, names, personal=()):
    """names: iterable of ROM-only names. Returns the JSON-able digest document."""
    one, many, maxn = set(), set(), 1
    for n in names:
        n = n.strip(); toks = TOK.findall(n)
        if len(n) < 4 or not toks: continue
        if len(toks) == 1: one.add(digest(key, '1', toks[0]))
        else: many.add(digest(key, 'n', ''.join(toks).lower())); maxn = max(maxn, len(toks))
    pers = set()
    for t in personal:
        t = ''.join(TOK.findall(t)).lower()
        if len(t) >= 3: pers.add(digest(key, 'p', t))
    return {'v': 1, 'check': digest(key, 'c', 'gate-key-check'), 'maxn': min(max(maxn, 2), 8), 'single': sorted(one), 'multi': sorted(many), 'personal': sorted(pers)}

class KeyedScanner(object):
    def __init__(self, key, doc, allow_phrases=()):
        if not key: raise ValueError('GATE_KEY is empty')
        if doc.get('check') != digest(key, 'c', 'gate-key-check'): raise ValueError('GATE_KEY does not match tools/public_gate/name_digests.json (wrong or rotated key): the keyed check would silently find nothing')
        self.key, self.maxn = key, int(doc.get('maxn', MAXN_DEFAULT))
        self.single, self.multi, self.personal = set(doc.get('single', ())), set(doc.get('multi', ())), set(doc.get('personal', ()))
        ph = sorted([a for a in allow_phrases if ' ' in a], key=len, reverse=True)
        ph = ph + [a.lower().replace(' ', '-') for a in ph]
        self.mask = re.compile('|'.join(re.escape(a) for a in ph)) if ph else None
        self._base = _mac(key)

    def _d(self, kind, s):
        h = self._base.copy(); h.update((kind + '|' + s).encode('utf8')); return h.hexdigest()[:32]

    def scan(self, text, label):
        """Returns [(label, category, id8)]."""
        t = self.mask.sub(' ', text) if self.mask else text
        ms = list(TOK.finditer(t)); toks = [m.group(0) for m in ms]; out, seen = [], set()
        for i, tok in enumerate(toks):
            if self.single and len(tok) >= 4:
                d = self._d('1', tok)
                if d in self.single and d not in seen: seen.add(d); out.append((label, 'ROM-only name', d[:8]))
            acc = ''; nm_ok = pr_ok = True
            for j in range(i, min(i + self.maxn, len(toks))):
                if j > i:
                    gap = t[ms[j - 1].end():ms[j].start()]
                    nm_ok = nm_ok and GAP_NAME.match(gap) is not None; pr_ok = pr_ok and GAP_PERS.match(gap) is not None
                    if not (nm_ok or pr_ok): break
                acc += toks[j].lower()
                if len(acc) > 80: break
                if nm_ok and self.multi and (j > i or len(acc) >= 4):   # a single token also matches the joined form (ZorblaxGate)
                    d = self._d('n', acc)
                    if d in self.multi and d not in seen: seen.add(d); out.append((label, 'ROM-only name (identifier form)', d[:8]))
                if pr_ok and self.personal and len(acc) >= 3:
                    d = self._d('p', acc)
                    if d in self.personal and d not in seen: seen.add(d); out.append((label, 'personal term', d[:8]))
        return out
