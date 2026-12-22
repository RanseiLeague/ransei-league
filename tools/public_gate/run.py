#!/usr/bin/env python3
"""Public-repo gate (CI and pre-push). Runs from a checkout of the PUBLIC repo with no ROM data: python3 tools/public_gate/run.py   (env GATE_KEY required).

Reuses the exported gate library (tools/export_gates.py, tools/export_public.py) for E1 to E5, E8 to E12 on the checked-out files, then adds the keyed
name / personal-term scan (tools/public_gate/keyed.py + name_digests.json) over file contents, file paths and every commit and tag message.
E6 (hashes against ROM-derived data) cannot run here; the local tool does it before every release. Findings print paths and digest ids only.
"""
from __future__ import annotations
import json, os, subprocess, sys
sys.dont_write_bytecode = True   # the gate checks that the tree is clean: it must not dirty it with __pycache__ itself

HERE = os.path.dirname(os.path.abspath(__file__)); TOOLS = os.path.dirname(HERE); ROOT = os.path.dirname(TOOLS)
sys.path.insert(0, TOOLS); sys.path.insert(0, HERE)
import export_public as X, export_gates as G, keyed

def commit_texts(root):
    r = subprocess.run(['git', '-C', root, 'log', '--all', '--format=%H%n%an <%ae>%n%cn <%ce>%n%B%x00'], capture_output=True, text=True)
    t = subprocess.run(['git', '-C', root, 'for-each-ref', '--format=%(refname) %(taggername) %(taggeremail)%0a%(contents)%x00', 'refs/tags'], capture_output=True, text=True)
    return [('(commit message)', c) for c in r.stdout.split('\0') if c.strip()] + [('(tag message)', c) for c in t.stdout.split('\0') if c.strip()]

def main(argv=None, root=ROOT, key=None):
    key = key if key is not None else os.environ.get('GATE_KEY', '')
    if not key: print('REFUSED: GATE_KEY is not set (fail closed).'); return 3
    docp = os.path.join(HERE, 'name_digests.json')
    if not os.path.exists(docp): print('REFUSED: tools/public_gate/name_digests.json missing.'); return 3
    doc = json.load(open(docp, encoding='utf8'))
    allow = X.load_lines(os.path.join(root, 'tools', 'rom_text_leak_allow.txt'))
    opts = X.Options(repo=root, names={}, allow_words=allow, ref=None, allow_missing_rom=True, run_leak_script=False, lock=None, run_tests=False)
    R = X.run_plan(opts)
    rules = X.parse_allowlist(open(os.path.join(root, 'tools', 'export_allowlist.txt'), encoding='utf8').read())
    excl = [r for r in rules if r.verb == 'exclude']
    kept = []
    for f in R.findings:   # an optional dynamic import of a file the allowlist deliberately excludes as dev-only is fine (the dev plan checks static imports before release)
        if f.gate == 'E12' and f.rule == 'reference to a file that is not exported':
            q = os.path.normpath(os.path.join(os.path.dirname(f.path), f.detail)).replace(os.sep, '/')
            if any(r.rx.match(q) or r.rx.match(q + '.js') for r in excl): continue
        kept.append(f)
    findings = [(f.gate, f.path, f.rule + ((' ' + f.detail) if f.detail else '')) for f in kept]
    pre = list(R.pre)
    try: sc = keyed.KeyedScanner(key, doc, allow)
    except ValueError as e: print('REFUSED: %s' % e); return 3
    texts = [(p, G.text_of(d)) for p, d in R.files.items() if not (G.sniff(d) or b'\0' in d[:8192])] + [(p, p) for p in R.files] + commit_texts(root)
    for label, t in texts:
        for lab, cat, d8 in sc.scan(t, label): findings.append(('E7' if cat.startswith('ROM') else 'E8', lab, '%s (digest %s)' % (cat, d8)))
    class C(object): pass
    c = C(); c.files = R.files; c.warnings = []
    for f in G.gate_tests(c): findings.append((f.gate, f.path, f.rule + ((' ' + f.detail) if f.detail else '')))
    print('public gate: %d files checked, %d findings, %d preflight problems' % (len(R.files), len(findings), len(pre)))
    for p in pre: print('  PREFLIGHT', p)
    for g, p, m in findings[:80]: print('  %s FAIL %s  [%s]' % (g, p, m))
    for w in c.warnings: print('  note:', w)
    return 1 if (findings or pre) else 0

if __name__ == '__main__':
    sys.exit(main())
