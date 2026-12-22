#!/usr/bin/env python3
"""Gated public export tool, part 1 (docs/EXPORT_TOOL_DESIGN.md, W4a): allowlist + hard denylist, preflight, gates E0..E12, plan report, stage-only build.

    python3 tools/export_public.py plan   [--commit SHA] [--report FILE] [--show-terms]    dry run: lists what would be included / excluded, runs every gate, writes nothing
    python3 tools/export_public.py build  --version 0.1.0                                   plan, then (only if everything passes) copy the files to _out/export/stage/<version>/
    python3 tools/export_public.py lock                                                     rewrite tools/export_gates.lock (a deliberate gate-file change)
    python3 tools/export_public.py selftest                                                 adversarial canary suite (tools/test_export_public.py)

Exit codes: 0 all gates pass | 1 at least one gate FAILED | 2 usage or allowlist/config error | 3 preflight refused (dirty dev tree, commit is not HEAD, gate files differ from the lock).
This tool never pushes, never touches a remote, never opens a network connection and never creates any commit (W4c adds the local commit step). Only `build` writes, and
only under _out/export/ (git-ignored), and only when every gate passed. Credentials never appear in any file.
"""
from __future__ import annotations
import argparse, datetime, hashlib, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import export_gates as G

TOOL_ROOT = os.path.dirname(HERE)
EXIT_OK, EXIT_GATE, EXIT_USAGE, EXIT_PREFLIGHT = 0, 1, 2, 3
CLASSES = {'code', 'test', 'doc', 'data', 'asset', 'legal', 'meta'}
GATE_FILES = ['tools/export_public.py', 'tools/export_gates.py', 'tools/export_allowlist.txt', 'tools/export_provenance.json', 'tools/export_public_contacts.txt',
              'tools/test_export_public.py', 'tools/export_release.py', 'tools/test_export_release.py', 'tools/public_gate_templates/pre-push', 'tools/public_gate_templates/gate.yml', 'tools/public_gate/keyed.py', 'tools/public_gate/run.py', 'tools/public_gate/name_digests.json', 'tools/test_public_gate.py',
              'tools/rom_text_leak_check.mjs', 'tools/rom_text_leak_allow.txt', 'tools/make_site.py']

# ---------------------------------------------------------------- hard denylist (compiled in; an allowlist line cannot override it)

DENY_COMPONENTS = {'_rom', '_out', '_ref', '_emu', '_site', 'out', '.claude', '.git', 'node_modules', '__pycache__', 'memory', '_export'}
DENY_PREFIX = ('.github/workflows/',)
DENY_FILES = {'docs/USER_NOTES.md', 'docs/COORDINATOR_HANDOFF.md', 'CLAUDE.md'}
DENY_EXT = {'.nds', '.sav', '.mln', '.bin', '.narc', '.nclr', '.ncgr', '.nanr', '.nftr', '.sdat', '.swav', '.sseq', '.sbnk', '.zip', '.gz', '.7z', '.pyc', '.pem',
            '.key', '.p12', '.command'}

def hard_deny(path, personal=()):
    parts = path.split('/'); base = parts[-1]
    for c in parts[:-1] + [base]:
        if c in DENY_COMPONENTS: return 'component ' + c
    if path.startswith(DENY_PREFIX): return 'public CI is written by the tool, not copied'
    if path in DENY_FILES: return 'private file'
    ext = os.path.splitext(base)[1].lower()
    if ext in DENY_EXT or re.match(r'^\.ml[a-z0-9]$', ext): return 'extension ' + ext
    if base.startswith('.env') or base == '.DS_Store': return 'env / OS file'
    low = path.lower()
    if G.OWNER_HANDLE in low or G.U in path: return 'personal term or absolute path in the file name'
    for t in personal:
        if len(t) >= 3 and t.lower() in low: return 'personal term in the file name'
    return ''

# ---------------------------------------------------------------- allowlist

class AllowlistError(Exception):
    pass

def glob_re(g):
    out, i = '', 0
    while i < len(g):
        c = g[i]
        if g.startswith('**/', i): out += '(?:.*/)?'; i += 3; continue
        if g.startswith('**', i): out += '.*'; i += 2; continue
        if c == '*': out += '[^/]*'
        elif c == '?': out += '[^/]'
        else: out += re.escape(c)
        i += 1
    return re.compile('^' + out + '$')

class Rule(object):
    def __init__(self, verb, cls, glob, limit, reason, lineno):
        self.verb, self.cls, self.glob, self.limit, self.reason, self.lineno = verb, cls, glob, limit, reason, lineno
        self.rx = glob_re(glob); self.hits = 0
    def __str__(self): return '%s %s %s (line %d)' % (self.verb, self.cls, self.glob, self.lineno)

def parse_allowlist(text):
    """`<include|exclude> <class> <glob> [limit=N]  # reason` per line; reason required; any ill-formed line is an error (never skipped)."""
    rules = []
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith('#'): continue
        body, _, reason = line.partition('#')
        reason = reason.strip(); f = body.split()
        if len(f) < 3 or len(f) > 4: raise AllowlistError('line %d: expected "<verb> <class> <glob> [limit=N] # reason"' % n)
        verb, cls, glob = f[0], f[1], f[2]; limit = None
        if verb not in ('include', 'exclude'): raise AllowlistError('line %d: verb must be include or exclude' % n)
        if cls not in CLASSES and not (verb == 'exclude' and cls == 'any'): raise AllowlistError('line %d: unknown class %r' % (n, cls))
        if not reason: raise AllowlistError('line %d: the reason after # is required' % n)
        if len(f) == 4:
            m = re.match(r'^limit=(\d+)$', f[3])
            if not m: raise AllowlistError('line %d: fourth field must be limit=N' % n)
            limit = int(m.group(1))
        if glob.startswith('/') or glob.startswith('!') or '..' in glob.split('/') or '\\' in glob or re.match(r'^[A-Za-z]:', glob) or '~' in glob:
            raise AllowlistError('line %d: glob must be repo-relative, no .., no absolute path, no negation' % n)
        rules.append(Rule(verb, cls, glob, limit, reason, n))
    return rules

# ---------------------------------------------------------------- git (read only; commands never write to the dev repo)

def git(repo, *args, **kw):
    r = subprocess.run(['git', '-C', repo] + list(args), capture_output=True, **kw)
    if r.returncode: raise RuntimeError('git %s failed: %s' % (' '.join(args), r.stderr.decode('utf8', 'replace')[:200]))
    return r.stdout

def tracked_at(repo, commit):
    out = {}
    for rec in git(repo, 'ls-tree', '-r', '-z', commit).split(b'\0'):
        if not rec: continue
        meta, _, path = rec.partition(b'\t'); mode, typ, sha = meta.decode().split()
        out[path.decode('utf8', 'surrogateescape')] = (mode, typ, sha)
    return out

def read_blobs(repo, shas):
    """sha -> bytes via one `git cat-file --batch` process."""
    p = subprocess.Popen(['git', '-C', repo, 'cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    out = {}
    for s in shas:
        p.stdin.write((s + '\n').encode()); p.stdin.flush()
        head = p.stdout.readline().split()
        if len(head) < 3 or head[1] != b'blob': out[s] = b''; continue
        n = int(head[2]); out[s] = p.stdout.read(n); p.stdout.read(1)
    p.stdin.close(); p.wait()
    return out

# ---------------------------------------------------------------- options and result

class Options(object):
    """Everything configurable. The CLI builds the real one; tests build synthetic ones (synthetic names, a fake reference directory). Gates are never switched off here:
    a missing source (no names, no reference) is itself a preflight failure unless the caller says it is the synthetic/CI form (allow_missing_rom=True, never from the CLI)."""
    def __init__(self, repo=TOOL_ROOT, **kw):
        self.repo = repo
        self.commit = kw.get('commit')
        self.allowlist = kw.get('allowlist') or os.path.join(repo, 'tools', 'export_allowlist.txt')
        self.provenance = kw.get('provenance') or os.path.join(repo, 'tools', 'export_provenance.json')
        self.contacts = kw.get('contacts') or os.path.join(repo, 'tools', 'export_public_contacts.txt')
        self.ack = kw.get('ack') or os.path.join(repo, 'tools', 'export_unclassified_ack.txt')
        self.lock = kw.get('lock', os.path.join(TOOL_ROOT, 'tools', 'export_gates.lock'))   # None = not checked (tests only)
        self.personal_file = kw.get('personal_file', os.path.join(repo, '_out', 'export', 'personal_terms.txt'))
        self.names = kw.get('names')                  # dict name->table; None = load the real list from _out
        self.allow_words = kw.get('allow_words')      # list; None = tools/rom_text_leak_allow.txt
        self.ref = kw.get('ref', 'real')              # 'real' | RefIndex | None
        self.run_leak_script = kw.get('run_leak_script', True)
        self.allow_missing_rom = kw.get('allow_missing_rom', False)
        self.show_terms = kw.get('show_terms', False)
        self.extra_text = kw.get('extra_text') or []  # [(label, text)] commit message / notes
        self.caps = kw.get('caps') or {}
        self.big_ok = kw.get('big_ok', {'vendor/three/build/three.module.js': 2 << 20, 'builder/dist/builder.js': 1 << 20})
        self.exec_ok = kw.get('exec_ok') or []
        self.parse_js = kw.get('parse_js', True)
        self.run_tests = kw.get('run_tests', False)       # E12 test run and make_site in the staged tree; the CLI turns it on (slow), unit tests with synthetic trees leave it off
        self.cache = kw.get('cache', os.path.join(repo, '_out', 'export', 'cache', 'ref_hashes.json'))


class Result(object):
    def __init__(self):
        self.exit = EXIT_OK; self.findings = []; self.pre = []; self.report = ''; self.files = {}; self.tree_hash = ''; self.modes = {}


def load_lines(path):
    if not path or not os.path.exists(path): return []
    return [l.strip() for l in open(path, encoding='utf8') if l.strip() and not l.strip().startswith('#')]

def load_real_names(root):
    """Python port of the name list of tools/rom_text_leak_check.mjs (read-only use of its inputs). Returns (names, allow_words) or raises FileNotFoundError."""
    D = os.path.join(root, '_out', 'data', 'decoded'); REF = os.path.join(root, '_out', 'ref_gen5')
    rd = lambda f: json.load(open(os.path.join(D, f), encoding='utf8'))
    recs = lambda f: (lambda j: j if isinstance(j, list) else j.get('records', []))(rd(f))
    slug = lambda s: re.sub(r'^-|-$', '', re.sub(r'[^a-z0-9]+', '-', s.lower()))
    csv = lambda f: [l.split(',') for l in open(os.path.join(REF, f), encoding='utf8').read().split('\n')[1:]]
    pub_moves = set(r[1] for r in csv('moves.csv') if len(r) > 1)
    pub_items = set(','.join(r[2:]).strip() for r in csv('item_names.csv') if len(r) > 2 and r[1] == '9')
    allow = set(load_lines(os.path.join(root, 'tools', 'rom_text_leak_allow.txt')))
    names = {}
    def add(t, n):
        if isinstance(n, str):
            n = n.strip()
            if len(n) >= 4 and n not in allow and n not in names: names[n] = t
    for f, t in [('Saihai.json', 'skill'), ('Tokusei.json', 'ability'), ('Kuni.json', 'kingdom'), ('Building.json', 'building'), ('Gimmick.json', 'gimmick'), ('Warlord.json', 'warlord'), ('Bushou.json', 'warlord')]:
        for r in recs(f):
            add(t, r.get('name'))
            if f == 'Warlord.json':
                for n in r.get('perfect_link_names') or []: add('warlord', n)
    for n in rd('WarlordNames.json'): add('warlord', n)
    for r in recs('Item.json'):
        if str(r.get('name')).strip() not in pub_items: add('item', r.get('name'))
    for r in recs('Waza.json'):
        if slug(str(r.get('name'))) not in pub_moves: add('move', r.get('name'))
    for r in recs('Pokemon.json'): names.pop(str(r.get('name')).strip(), None)
    return names, sorted(allow)

def real_ref(root, cache):
    tdir = os.path.join(root, '_out', 'text'); ddir = os.path.join(root, '_out', 'data', 'decoded')
    texts = sorted(os.path.join(tdir, f) for f in os.listdir(tdir) if f.endswith('.txt')) if os.path.isdir(tdir) else []
    tables = sorted(os.path.join(ddir, f) for f in os.listdir(ddir) if f.endswith('.json')) if os.path.isdir(ddir) else []
    return G.RefIndex(hash_roots=[os.path.join(root, d) for d in ('_out', '_rom') if os.path.isdir(os.path.join(root, d))],
                      chunk_roots=[os.path.join(root, '_out', 'data'), os.path.join(root, '_out', 'text')], text_files=texts, table_files=tables, cache=cache)

# ---------------------------------------------------------------- the plan

def sha_file(p):
    return hashlib.sha256(open(p, 'rb').read()).hexdigest()

def gate_lock_check(opts):
    if opts.lock is None: return []
    if not os.path.exists(opts.lock): return ['gate lock file missing: %s (run `export_public.py lock` once, as a deliberate commit)' % os.path.relpath(opts.lock, TOOL_ROOT)]
    want = {}
    for l in load_lines(opts.lock):
        h, _, p = l.partition('  '); want[p.strip()] = h.strip()
    bad = []
    for p in GATE_FILES:
        f = os.path.join(TOOL_ROOT, p)
        have = sha_file(f) if os.path.exists(f) else 'missing'
        if want.get(p) != have: bad.append('gate file differs from tools/export_gates.lock: ' + p)
    return bad

def run_plan(opts):
    R = Result(); repo = opts.repo
    # ---- E0 preflight
    try:
        head = git(repo, 'rev-parse', 'HEAD').decode().strip()
    except Exception as e:
        R.pre.append('not a git repository with a commit: %s' % e); R.exit = EXIT_PREFLIGHT; R.report = render(R, opts, None, [], {}, [], {}, head=''); return R
    commit = head
    if opts.commit:
        try: commit = git(repo, 'rev-parse', opts.commit + '^{commit}').decode().strip()
        except Exception: R.pre.append('commit %s not found' % opts.commit); commit = head
        if commit != head: R.pre.append('commit %s is not HEAD (%s): the export runs from the tip of a clean checkout only' % (opts.commit, head[:12]))
    dirty = git(repo, 'status', '--porcelain').decode().splitlines()
    if dirty:
        R.pre.append('dev tree is not clean (%d changed/untracked paths, e.g. %s): commit or stash first; the gates below ran on the committed blobs of HEAD for information only' % (len(dirty), dirty[0][3:]))
    R.pre.extend(gate_lock_check(opts))
    # ---- allowlist
    try:
        rules = parse_allowlist(open(opts.allowlist, encoding='utf8').read())
    except (AllowlistError, OSError) as e:
        R.exit = EXIT_USAGE; R.pre.append('allowlist error: %s' % e); R.report = render(R, opts, None, [], {}, [], {}, head=head); return R
    # ---- sources for the ROM-derived gates
    personal = [OWNER for OWNER in [G.OWNER_HANDLE]] + load_lines(opts.personal_file)
    names, allow = opts.names, opts.allow_words
    if names is None:
        try: names, allow = load_real_names(repo)
        except (OSError, ValueError, KeyError) as e:
            names, allow = {}, []
            if not opts.allow_missing_rom: R.pre.append('ROM-derived name list unavailable (_out/data/decoded missing?): %s' % e)
    if allow is None: allow = load_lines(os.path.join(repo, 'tools', 'rom_text_leak_allow.txt'))
    ref = opts.ref
    if ref == 'real':
        if not os.path.isdir(os.path.join(repo, '_out', 'data', 'decoded')):
            ref = None
            if not opts.allow_missing_rom: R.pre.append('_out/data/decoded missing: E6 cannot run (ROM-derived reference needed)')
        else: ref = real_ref(repo, opts.cache)
    # ---- classify
    entries = tracked_at(repo, commit)
    exported, excluded, unclassified = {}, {}, []
    for path, (mode, typ, sha) in sorted(entries.items()):
        why = hard_deny(path, personal)
        if why: excluded[path] = 'hard deny: ' + why; continue
        ex = next((r for r in rules if r.verb == 'exclude' and r.rx.match(path)), None)
        if ex: ex.hits += 1; excluded[path] = 'exclude: ' + ex.reason; continue
        inc = next((r for r in rules if r.verb == 'include' and r.rx.match(path)), None)
        if inc: inc.hits += 1; exported[path] = inc.cls; continue
        unclassified.append(path)
    for r in rules:
        if r.verb == 'include' and r.limit is not None and r.hits > r.limit: R.findings.append(G.Finding('E1', r.glob, 'include rule matches %d files, limit=%d' % (r.hits, r.limit), str(r)))
    for p in exported:
        w = hard_deny(p, personal)
        if w: R.findings.append(G.Finding('E1', p, 'exported path hits the hard denylist (post-check)', w))
    blobs = read_blobs(repo, sorted(set(entries[p][2] for p in exported)))
    files, modes = {}, {}
    for p in exported:
        mode, typ, sha = entries[p]; modes[p] = mode if typ == 'blob' else '160000'; d = blobs[sha] if typ == 'blob' else b''
        if mode == '120000': d = d  # symlink target stays as blob text; E9 reports it
        if not (G.sniff(d) or b'\0' in d[:8192]): d = d.replace(b'\r\n', b'\n')
        files[p] = d
    prov = {}
    if os.path.exists(opts.provenance):
        try:
            j = json.load(open(opts.provenance, encoding='utf8')); prov = {e['path']: e for e in j.get('files', [])}
        except Exception as e: R.pre.append('provenance manifest does not parse: %s' % e)
    ctx = G.Ctx(files, exported, modes, names=names, allow_phrases=allow, personal_terms=personal, contacts=load_lines(opts.contacts), provenance=prov, dev_sha=commit,
                ref=ref, exec_ok=opts.exec_ok, big_ok=opts.big_ok, caps=opts.caps, show_terms=opts.show_terms, dev_only=set(excluded))
    scanner = G.NameScanner(names, allow, show=opts.show_terms)
    gate_out = {}
    gate_out['E1'] = [f for f in R.findings if f.gate == 'E1']
    gate_out['E2'] = G.gate_e2(ctx, lambda p, g: scanner.scan(p, p, g) + [])
    gate_out['E3'] = G.gate_e3(ctx, G.parse_js if opts.parse_js else None)
    if opts.parse_js: gate_out['E3'] += G.parse_ts(ctx)
    gate_out['E4'] = G.gate_e4(ctx)
    gate_out['E5'] = G.gate_e5(ctx)
    gate_out['E6'] = G.gate_e6(ctx)
    e7 = G.gate_e7(ctx, scanner)
    for label, text in opts.extra_text: e7 += scanner.scan(text, label, 'E7')
    if opts.run_leak_script and names and not opts.allow_missing_rom: e7 += run_leak_script(files)
    gate_out['E7'] = e7
    gate_out['E8'] = G.gate_e8(ctx, opts.extra_text)
    gate_out['E9'] = G.gate_e9(ctx)
    gate_out['E10'] = G.gate_e10(ctx)
    gate_out['E11'] = []   # filled below
    gate_out['E12'] = G.gate_e12(ctx)
    if opts.run_tests:
        gate_out['E12'] += G.gate_make_site(ctx)
        gate_out['E12'] += G.gate_tests(ctx)
    # E11 reproducibility: collect twice independently, compare manifest hashes
    h1 = manifest_hash(files)
    entries2 = tracked_at(repo, commit); blobs2 = read_blobs(repo, sorted(set(entries2[p][2] for p in exported if p in entries2)))
    files2 = {}
    for p in exported:
        d = blobs2.get(entries2[p][2], b'') if p in entries2 else b''
        if not (G.sniff(d) or b'\0' in d[:8192]): d = d.replace(b'\r\n', b'\n')
        files2[p] = d
    if manifest_hash(files2) != h1: gate_out['E11'].append(G.Finding('E11', '(tree)', 'two independent collections of the same commit differ'))
    R.tree_hash = h1; R.files = files; R.modes = modes; R.findings = [f for fs in gate_out.values() for f in fs]
    if R.pre: R.exit = EXIT_PREFLIGHT
    elif R.findings: R.exit = EXIT_GATE
    R.report = render(R, opts, rules, sorted(exported), gate_out, unclassified, excluded, head=head, commit=commit, ctx=ctx, names=names, ref=ref)
    return R

def manifest_hash(files):
    return hashlib.sha256('\n'.join('%s %s' % (p, hashlib.sha256(files[p]).hexdigest()) for p in sorted(files)).encode()).hexdigest()

def run_leak_script(files):
    """The unchanged tools/rom_text_leak_check.mjs over a temporary copy (read-only use). Exit 0 required."""
    script = os.path.join(TOOL_ROOT, 'tools', 'rom_text_leak_check.mjs')
    tmp = tempfile.mkdtemp(prefix='export_leak_')
    try:
        for p, d in files.items():
            dst = os.path.join(tmp, p); os.makedirs(os.path.dirname(dst), exist_ok=True); open(dst, 'wb').write(d)
        r = subprocess.run(['node', script, '--dir', tmp], capture_output=True, text=True, cwd=tmp, timeout=600)
        if r.returncode == 0: return []
        n = max(0, len(r.stdout.strip().splitlines()) - 2)
        return [G.Finding('E7', '(tools/rom_text_leak_check.mjs)', 'the existing leak gate reports %d hit line(s) on the staged tree' % n if r.stdout else 'leak check script failed to run', (r.stderr or '')[:120].strip())]
    except Exception as e:
        return [G.Finding('E7', '(tools/rom_text_leak_check.mjs)', 'leak check script could not run', str(e)[:120])]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

# ---------------------------------------------------------------- report

def render(R, opts, rules, exported, gate_out, unclassified, excluded, head='', commit='', ctx=None, names=None, ref=None):
    L = []; add = L.append
    add('# Export plan (dry run)'); add('')
    add('dev commit: %s   tree manifest sha256: %s' % ((commit or head)[:12], R.tree_hash[:12] or '-'))
    add('tools: python %s, node %s, git %s' % (sys.version.split()[0], _ver(['node', '--version']), _ver(['git', '--version']).replace('git version ', '')))
    add('')
    add('## E0 preflight: %s' % ('FAIL' if R.pre else 'PASS'))
    for p in R.pre: add('  - ' + p)
    if rules is None:
        add('(stopped: allowlist not usable)'); add(''); add('RESULT: REFUSED' if R.exit == EXIT_PREFLIGHT else 'RESULT: CONFIG ERROR'); add('exit code %d' % R.exit); return '\n'.join(L) + '\n'
    tot = sum(len(d) for d in R.files.values())
    add(''); add('## What would be included: %d files, %d bytes' % (len(exported), tot))
    by = {}
    for p in exported:
        k = p.split('/')[0] if '/' in p else '(root)'; c = by.setdefault(k, [0, 0]); c[0] += 1; c[1] += len(R.files[p])
    for k, (n, b) in sorted(by.items()): add('  %-14s %5d files %9d bytes' % (k, n, b))
    add(''); add('## What would be excluded: %d files' % len(excluded))
    cnt = {}
    for p, why in excluded.items(): cnt[why] = cnt.get(why, 0) + 1
    for why, n in sorted(cnt.items(), key=lambda x: -x[1])[:25]: add('  %5d  %s' % (n, why))
    add(''); add('## Unclassified (tracked, matches no rule, so NOT exported): %d files' % len(unclassified))
    ud = {}
    for p in unclassified: k = p.split('/')[0] if '/' in p else '(root)'; ud[k] = ud.get(k, 0) + 1
    for k, n in sorted(ud.items()): add('  %5d  %s' % (n, k))
    ack = {}
    for l in load_lines(opts.ack):
        a, _, b = l.partition('\t'); ack[a.strip()] = b.strip()
    drift = sorted(k for k in set(ud) | set(ack) if str(ud.get(k, 0)) != ack.get(k, '0'))
    if os.path.exists(opts.ack):
        add('  acknowledged list: %s' % ('matches' if not drift else 'DIFFERS for: ' + ', '.join(drift) + ' (warning; update tools/export_unclassified_ack.txt after review)'))
    else: add('  (no tools/export_unclassified_ack.txt yet)')
    stale = [r for r in rules if r.hits == 0]
    add(''); add('## Stale rules (match nothing): %d' % len(stale))
    for r in stale[:40]: add('  - ' + str(r))
    add(''); add('## Gates')
    for g in ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12']:
        fs = gate_out.get(g, [])
        note = ''
        if g == 'E6' and ref is None: note = '  (NOT RUN: no ROM-derived reference on this machine)'
        if g == 'E7': note = '  (%d ROM-only names)' % len(names or {}) if names else '  (NO NAME LIST: not run)'
        add('  %-4s %s%s' % (g, 'FAIL (%d)' % len(fs) if fs else 'PASS', note))
    for g in ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12']:
        fs = gate_out.get(g, [])
        if not fs: continue
        add(''); add('### %s findings (%d)' % (g, len(fs)))
        for f in fs[:60]: add('  ' + f.line(opts.show_terms))
        if len(fs) > 60:
            add('  ... %d more (by file: %s)' % (len(fs) - 60, ', '.join('%s x%d' % (k, n) for k, n in _top(fs[60:]))))
        add('  files with findings: %d' % len(set(f.path for f in fs)))
    if ctx and ctx.warnings:
        add(''); add('## Warnings')
        for w in ctx.warnings: add('  - ' + w)
    add(''); add('## Not covered in this version: %s' % ('commit / identity (E13) / receipts / pre-push hook run in `build --notes` and `approve` (tools/export_release.py); CI keyed gates are W4d.' if opts.run_tests else 'E12 test run and make_site in staging were OFF for this run (synthetic options).'))
    add(''); add('RESULT: ' + ('PASS (every gate green; a `build` may stage)' if R.exit == EXIT_OK else 'REFUSED (preflight)' if R.exit == EXIT_PREFLIGHT else 'FAIL (gates)'))
    add('exit code %d' % R.exit)
    return '\n'.join(L) + '\n'

def _top(fs):
    c = {}
    for f in fs: c[f.path] = c.get(f.path, 0) + 1
    return sorted(c.items(), key=lambda x: -x[1])[:3]

def _ver(cmd):
    try: return subprocess.run(cmd, capture_output=True, text=True).stdout.strip().lstrip('v')
    except Exception: return '?'

# ---------------------------------------------------------------- build (stage only)

def stage(R, opts, version):
    """Only called when R.exit == 0. Writes under <repo>/_out/export/stage/<version>/ and nowhere else."""
    base = os.path.realpath(os.path.join(opts.repo, '_out', 'export', 'stage'))
    dest = os.path.realpath(os.path.join(base, version))
    if not dest.startswith(base + os.sep): raise RuntimeError('stage path escapes the stage dir')
    if os.path.exists(dest): shutil.rmtree(dest)
    for p, d in sorted(R.files.items()):
        t = os.path.join(dest, p); os.makedirs(os.path.dirname(t), exist_ok=True)
        with open(t, 'wb') as f: f.write(d)
        os.chmod(t, 0o644); os.utime(t, (0, 0))
    man = {'version': version, 'tree_manifest_sha256': R.tree_hash, 'files': len(R.files), 'note': 'stage only: no commit, no remote (W4c adds the local commit step)'}
    with open(os.path.join(dest, '..', version + '.manifest.json'), 'w') as f: json.dump(man, f, indent=1)
    return dest

def do_build(opts, version):
    """plan, then stage only if every gate passed. Returns (Result, stage dir or None). A failing run writes nothing."""
    R = run_plan(opts)
    return R, (stage(R, opts, version) if R.exit == EXIT_OK else None)

def write_lock(path):
    L = ['# SHA-256 of the gate files (docs/EXPORT_TOOL_DESIGN.md 3.6). Changing this file is a deliberate commit.']
    for p in GATE_FILES:
        f = os.path.join(TOOL_ROOT, p)
        L.append('%s  %s' % (sha_file(f) if os.path.exists(f) else 'missing', p))
    open(path, 'w').write('\n'.join(L) + '\n')

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    sub = ap.add_subparsers(dest='cmd')
    for n in ('plan', 'build'):
        s = sub.add_parser(n); s.add_argument('--commit'); s.add_argument('--report'); s.add_argument('--show-terms', action='store_true'); s.add_argument('--no-cache', action='store_true')
        if n == 'build': s.add_argument('--version', required=True); s.add_argument('--notes', help='release notes file (docs/release_notes/<version>.md); with it, build also makes the local release commit and tag and runs E13')
    ap_ = sub.add_parser('approve'); ap_.add_argument('--version', required=True); ap_.add_argument('--tree', required=True, help='first 12 characters of the git tree id printed by build'); ap_.add_argument('--report')
    sub.add_parser('lock'); sub.add_parser('selftest')
    a = ap.parse_args(argv)
    if a.cmd == 'selftest':
        return subprocess.call([sys.executable, os.path.join(HERE, 'test_export_public.py')])
    if a.cmd == 'lock':
        write_lock(os.path.join(TOOL_ROOT, 'tools', 'export_gates.lock')); print('wrote tools/export_gates.lock'); return 0
    if a.cmd == 'approve':
        import export_release as X
        try: r = X.approve(TOOL_ROOT, a.version, a.tree, a.report)
        except X.ReleaseError as e: print('REFUSED: %s' % e); return EXIT_GATE
        print(json.dumps(r, indent=1)); print('Receipt written and pre-push hook installed. Nothing was pushed: push by hand from _out/export/public.'); return EXIT_OK
    if a.cmd not in ('plan', 'build'): ap.print_help(); return EXIT_USAGE
    if a.cmd == 'build' and not re.match(r'^\d+\.\d+\.\d+$', a.version): print('version must look like 0.1.0'); return EXIT_USAGE
    opts = Options(commit=a.commit, show_terms=a.show_terms, cache=None if a.no_cache else Options().cache, run_tests=True)
    notes = None
    if a.cmd == 'build' and a.notes:
        if not os.path.exists(a.notes): print('notes file not found: %s' % a.notes); return EXIT_USAGE
        notes = open(a.notes, encoding='utf8').read(); opts.extra_text = [('release notes', notes)]
    if a.cmd == 'build': R, dest = do_build(opts, a.version)
    else: R, dest = run_plan(opts), None
    print(R.report)
    if a.report:
        rp = os.path.realpath(a.report); ok = os.path.realpath(os.path.join(TOOL_ROOT, '_out'))
        if not rp.startswith(ok + os.sep): print('--report must be under _out/ (git-ignored)'); return EXIT_USAGE
        os.makedirs(os.path.dirname(rp), exist_ok=True); open(rp, 'w').write(R.report)
    if a.cmd == 'build':
        print('staged %d files to %s' % (len(R.files), os.path.relpath(dest, TOOL_ROOT)) if dest else 'build refused: nothing written')
        if dest and notes is not None:
            import export_release as X
            wd = X.work_dir(TOOL_ROOT)
            try:
                c, t = X.commit_release(dest, os.path.join(wd, 'public'), a.version, notes, dev_shas=[git(TOOL_ROOT, 'rev-parse', 'HEAD').decode().strip()],
                                        personal=load_lines(opts.personal_file), home=os.path.join(wd, 'home'))
            except X.ReleaseError as e: print('RELEASE COMMIT REFUSED: %s' % e); return EXIT_GATE
            print('local release commit %s\ntree %s\nE13 PASS (the CI template is part of the commit). Next: review, then `approve --version %s --tree %s`' % (c, t, a.version, t[:12]))
    return R.exit

if __name__ == '__main__':
    sys.exit(main())
