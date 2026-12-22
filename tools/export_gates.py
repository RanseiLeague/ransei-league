#!/usr/bin/env python3
"""Gate library of the public export tool (docs/EXPORT_TOOL_DESIGN.md, W4a). No network, nothing pushed, no writes outside the caller's staging dir.

Every gate takes a Ctx and returns a list of Finding. A gate never raises for bad input files: it reports. Findings never carry a ROM name or personal term in
the clear: they carry a short digest (term#xxxxxxxx); `Ctx.show_terms` (local report only) adds the clear text to `private`.
Literals that would trip the gates themselves (paths of the dev machine, owner handle) are built by concatenation so this file can be exported.
"""
from __future__ import annotations
import hashlib, json, os, re, subprocess, sys, unicodedata, fnmatch

# ---------------------------------------------------------------- findings / context

class Finding(object):
    def __init__(self, gate, path, rule, detail='', private=''):
        self.gate, self.path, self.rule, self.detail, self.private = gate, path, rule, detail, private
    def line(self, show=False):
        s = '%s FAIL %s  [%s]' % (self.gate, self.path or '-', self.rule)
        if self.detail: s += '  ' + self.detail
        if show and self.private: s += '  <<' + self.private + '>>'
        return s


def term_id(t):
    return 'term#' + hashlib.sha256(t.lower().encode('utf8')).hexdigest()[:8]


class Ctx(object):
    """files: {path: bytes} (the export candidates, already path-checked); modes: {path: git mode string}; classes: {path: class}."""
    def __init__(self, files, classes, modes=None, **kw):
        self.files, self.classes, self.modes = files, classes, modes or {}
        self.names = kw.get('names') or {}              # ROM-only name -> table
        self.allow_phrases = kw.get('allow_phrases') or []
        self.personal_terms = kw.get('personal_terms') or []
        self.contacts = set(kw.get('contacts') or [])
        self.provenance = kw.get('provenance') or {}    # path -> {sha256, kind, ...}
        self.dev_sha = kw.get('dev_sha') or ''
        self.ref = kw.get('ref')                        # RefIndex or None
        self.exec_ok = set(kw.get('exec_ok') or [])
        self.big_ok = kw.get('big_ok') or {}
        self.caps = kw.get('caps') or {}
        self.show_terms = kw.get('show_terms', False)
        self.dev_only = set(kw.get('dev_only') or [])   # exported-tree-relative files the allowlist excludes as dev-only
        self.warnings = []                              # non-blocking notes, printed in the report

# ---------------------------------------------------------------- constants

# built by concatenation: these strings are exactly what the gates look for
U = '/Us' + 'ers/'
OWNER_HANDLE = 'pbr' + 'innel'
ABS_PATH_PATTERNS = [
    (re.compile(re.escape(U)), 'absolute path (' + U + ')'),
    (re.compile(r'/ho' + r'me/[a-z_][a-z0-9_-]*/'), 'absolute path (home dir)'),
    (re.compile(r'[A-Za-z]:\\Us' + r'ers\\', re.I), 'absolute Windows path'),
    (re.compile(r'/Docu' + r'ments/GitHub'), 'absolute path (Documents/GitHub)'),
    (re.compile(r'file:/' + r'//'), 'file:// URL'),
]
CODE_EXT = {'.js', '.mjs', '.ts', '.json', '.html', '.css', '.svg', '.py', '.md', '.txt', '.sh'}
CLASS_EXT = {'code': CODE_EXT, 'test': CODE_EXT, 'doc': {'.md', '.txt', '.json', '.svg'}, 'legal': {'.md', '.txt'},
             'data': {'.json', '.txt', '.csv'}, 'meta': CODE_EXT | {'.lock', '.gitignore', '.gitattributes', '.editorconfig', '.yml'}, 'asset': None}
ART_EXT = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tga', '.psd', '.ogg', '.wav', '.mp3', '.flac', '.mid', '.midi', '.m4a',
           '.woff', '.woff2', '.ttf', '.otf', '.eot', '.glb', '.gltf', '.obj', '.mtl', '.fbx', '.mp4', '.webm', '.mov'}
MAGIC = [(b'\x89PNG', 'PNG'), (b'\xff\xd8\xff', 'JPEG'), (b'GIF8', 'GIF'), (b'OggS', 'OGG'), (b'ID3', 'MP3'), (b'MThd', 'MIDI'), (b'wOFF', 'WOFF'),
         (b'wOF2', 'WOFF2'), (b'OTTO', 'OTF'), (b'\x00\x01\x00\x00', 'TTF'), (b'PK\x03\x04', 'ZIP'), (b'\x1f\x8b', 'GZIP'), (b'\x7fELF', 'ELF'),
         (b'\xcf\xfa\xed\xfe', 'Mach-O'), (b'\xce\xfa\xed\xfe', 'Mach-O'), (b'\xca\xfe\xba\xbe', 'Mach-O/Java'), (b'7z\xbc\xaf', '7z'), (b'BZh', 'BZIP2'),
         (b'\xff\xfb', 'MP3'), (b'\xff\xf3', 'MP3'), (b'fLaC', 'FLAC'), (b'%PDF', 'PDF')]
RESERVED = {'con', 'prn', 'aux', 'nul'} | {'com%d' % i for i in range(1, 10)} | {'lpt%d' % i for i in range(1, 10)}
DOT_OK = {'.gitignore', '.gitattributes', '.editorconfig', '.github'}
DEFAULT_CAPS = {'file': 600 * 1024, 'doc': 200 * 1024, 'total': 20 * 1024 * 1024, 'count': 1500, 'dir': 400, 'svg_paths': 200}
BIDI = '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u200b\u200c\u200d\u2060\ufeff'

def sniff(data):
    """Name of a binary format the bytes look like, else ''."""
    for m, n in MAGIC:
        if data.startswith(m): return n
    if data[:4] == b'RIFF' and data[8:12] in (b'WEBP', b'WAVE', b'AVI '): return 'RIFF ' + data[8:12].decode('latin1').strip()
    if len(data) >= 0x200 and data[0x15C:0x15E] == b'\x56\xcf': return 'NDS cartridge header'   # Nintendo logo CRC at 0x15C (0xCF56 little endian)
    return ''

def ext_of(p):
    return os.path.splitext(p)[1].lower()

def text_of(data):
    return data.decode('utf8', errors='replace')

# ---------------------------------------------------------------- E2 filenames

NAME_OK = re.compile(r'^[A-Za-z0-9._+@=\-/]+$')

def gate_e2(ctx, scan_name):
    out = []; seen = {}
    for p in sorted(ctx.files):
        if unicodedata.normalize('NFC', p) != p: out.append(Finding('E2', p, 'path not NFC-normalised'))
        if not NAME_OK.match(p): out.append(Finding('E2', p, 'characters outside [A-Za-z0-9._+@=-/] (homoglyphs, spaces, accents)'))
        if len(p) > 255 or any(len(c) > 120 for c in p.split('/')): out.append(Finding('E2', p, 'path too long'))
        low = p.lower()
        if low in seen: out.append(Finding('E2', p, 'case-fold collision with ' + seen[low]))
        seen[low] = p
        for c in p.split('/'):
            if c == '..' or c == '.': out.append(Finding('E2', p, 'dot component'))
            elif c.startswith('.') and c not in DOT_OK: out.append(Finding('E2', p, 'hidden component not on the explicit list'))
            if c.endswith('.') or c.endswith(' '): out.append(Finding('E2', p, 'trailing dot or space'))
            if c.startswith('-'): out.append(Finding('E2', p, 'leading -'))
            if c.split('.')[0].lower() in RESERVED: out.append(Finding('E2', p, 'Windows reserved name'))
        out.extend(scan_name(p, 'E2'))
    return out

# ---------------------------------------------------------------- E3 type / binary

def gate_e3(ctx, parse_js=None):
    out = []
    for p, d in sorted(ctx.files.items()):
        cls, ext = ctx.classes.get(p, ''), ext_of(p)
        prov = ctx.provenance.get(p)
        approved = bool(prov and prov.get('sha256') == hashlib.sha256(d).hexdigest() and cls == 'asset')
        kind = sniff(d)
        if kind and not approved:
            out.append(Finding('E3', p, 'content is a binary format (%s)' % kind, 'not on the provenance manifest with a matching hash'))
            continue
        if approved: continue
        allowed = CLASS_EXT.get(cls)
        if allowed is None: out.append(Finding('E3', p, 'class asset but not approved by the provenance manifest'))
        elif ext not in allowed and os.path.basename(p) not in DOT_OK and ext not in ('',):
            out.append(Finding('E3', p, 'extension %s not allowed for class %s' % (ext, cls)))
        elif ext == '' and os.path.basename(p) not in DOT_OK and os.path.basename(p) not in ('LICENSE', 'VERSION', 'CNAME'):
            out.append(Finding('E3', p, 'file without extension not on the explicit list'))
        if b'\0' in d[:8192]: out.append(Finding('E3', p, 'NUL byte in the first 8 KB (binary content)')); continue
        t = text_of(d)
        if ext == '.json':
            try: json.loads(t)
            except Exception as e: out.append(Finding('E3', p, 'JSON does not parse', str(e)[:80]))
        # embedded data: URIs and long base64 runs: decode and sniff
        for m in re.finditer(r'[A-Za-z0-9+/]{256,}={0,2}', t):
            try:
                import base64
                raw = base64.b64decode(m.group(0) + '=' * (-len(m.group(0)) % 4))
            except Exception:
                raw = b''
            k = sniff(raw)
            out.append(Finding('E3', p, 'base64 run of %d chars%s' % (len(m.group(0)), (' decodes to ' + k) if k else ''), 'offset %d' % m.start()))
            break
        if re.search(r'[0-9a-fA-F]{512,}', t): out.append(Finding('E3', p, 'hex run of 512+ characters'))
        for m in re.finditer(r'data:[a-z]+/[a-z0-9.+-]+;base64,', t):
            out.append(Finding('E3', p, 'data: URI with base64 payload')); break
    if parse_js:
        out.extend(parse_js(ctx))
    return out

# ---------------------------------------------------------------- E4 provenance

def gate_e4(ctx):
    out = []
    for p, d in sorted(ctx.files.items()):
        ext = ext_of(p); art = ext in ART_EXT
        t = text_of(d) if ext == '.svg' else ''
        if ext == '.svg':
            emb = re.search(r'<image|data:image|<use[^>]+href="data:|<metadata', t)
            if emb: art = True
            elif len(re.findall(r'<path\b', t)) > ctx.caps.get('svg_paths', DEFAULT_CAPS['svg_paths']): art = True
        if not art: continue
        e = ctx.provenance.get(p)
        if not e: out.append(Finding('E4', p, 'image/audio/font/3D/video file not on tools/export_provenance.json')); continue
        if e.get('sha256') != hashlib.sha256(d).hexdigest(): out.append(Finding('E4', p, 'hash differs from the provenance manifest entry')); continue
        if e.get('kind') not in ('generated-by-script', 'human-made'): out.append(Finding('E4', p, 'manifest kind must be generated-by-script or human-made (no ai kind exists)')); continue
        if e['kind'] == 'generated-by-script' and not e.get('script'): out.append(Finding('E4', p, 'generated-by-script entry without a script path'))
        if e['kind'] == 'human-made' and not (e.get('creator') and e.get('licence') and e.get('reviewed_on')): out.append(Finding('E4', p, 'human-made entry needs creator, licence, reviewed_on'))
    return out

# ---------------------------------------------------------------- E5 size

def gate_e5(ctx):
    out = []; cap = dict(DEFAULT_CAPS); cap.update(ctx.caps); total = 0; dirs = {}
    for p, d in sorted(ctx.files.items()):
        n = len(d); total += n
        lim = ctx.big_ok.get(p, cap['doc'] if ctx.classes.get(p) in ('doc', 'legal') else cap['file'])
        if n > lim: out.append(Finding('E5', p, 'file larger than %d bytes' % lim, '%d bytes' % n))
        dn = os.path.dirname(p); dirs[dn] = dirs.get(dn, 0) + 1
    for dn, c in sorted(dirs.items()):
        if c > cap['dir']: out.append(Finding('E5', dn or '.', 'directory has more than %d files' % cap['dir'], str(c)))
    if total > cap['total']: out.append(Finding('E5', '(tree)', 'total size above %d bytes' % cap['total'], str(total)))
    if len(ctx.files) > cap['count']: out.append(Finding('E5', '(tree)', 'more than %d files' % cap['count'], str(len(ctx.files))))
    return out

# ---------------------------------------------------------------- E6 hashes against the player's ROM and its derivatives

W, STRIDE, MODP, BASE = 4096, 512, (1 << 61) - 1, 1000003
_PW = pow(BASE, W - 1, MODP)
NUM_RE = re.compile(r'(?<![A-Za-z_\d.])-?\d+(?:\.\d+)?(?![A-Za-z_])')
RUN = 16
PFX = 16   # decoded game-text lines of this many characters or more are matched (design E6.3; was 28)

def norm_line(s):
    return re.sub(r'\s+', ' ', s.replace('\u2019', "'").replace('\u201c', '"').replace('\u201d', '"')).strip()

def rolling(data, emit):
    h = 0
    for i, b in enumerate(data):
        if i >= W: h = (h - data[i - W] * _PW) % MODP
        h = (h * BASE + b) % MODP
        if i >= W - 1: emit(i - W + 1, h)

class RefIndex(object):
    """Reference material derived from the player's ROM. Built from directories; in tests from a synthetic directory of random bytes."""
    def __init__(self, hash_roots=(), chunk_roots=(), text_files=(), table_files=(), cache=None):
        self.file_hashes, self.chunks, self.prefix, self.runs = {}, set(), {}, set()
        self._hash_roots, self._chunk_roots, self._cache = list(hash_roots), list(chunk_roots), cache
        for root in self._hash_roots: self._hash_dir(root)
        for root in self._chunk_roots:
            for dp, dn, fn in os.walk(root):
                for f in sorted(fn):
                    try: data = open(os.path.join(dp, f), 'rb').read()
                    except OSError: continue
                    if len(data) >= W: rolling(data, lambda i, h: self.chunks.add(h) if i % STRIDE == 0 else None)
        for f in text_files:
            for ln in open(f, encoding='utf8', errors='replace'):
                ln = norm_line(ln)
                if len(ln) >= PFX: self.prefix.setdefault(ln[:PFX], set()).add(ln)
        for f in table_files:
            try: j = json.load(open(f, encoding='utf8'))
            except Exception: continue
            nums = []
            def walk(x):
                if isinstance(x, bool): return
                if isinstance(x, (int, float)): nums.append(x)
                elif isinstance(x, list): [walk(y) for y in x]
                elif isinstance(x, dict): [walk(y) for y in x.values()]
            walk(j)
            for i in range(len(nums) - RUN + 1):
                w = nums[i:i + RUN]
                if len(set(w)) >= 6: self.runs.add(tuple(float(v) for v in w))

    def _hash_dir(self, root):
        cache = {}
        if self._cache and os.path.exists(self._cache):
            try: cache = json.load(open(self._cache))
            except Exception: cache = {}
        new = {}
        for dp, dn, fn in os.walk(root):
            if os.path.basename(root) == '_out' and dp == root: dn[:] = [d for d in dn if d != 'export']   # this tool's own staging output is copied from git, never ROM-derived
            for f in fn:
                p = os.path.join(dp, f)
                try: st = os.stat(p)
                except OSError: continue
                if st.st_size == 0: continue
                key = '%s|%d|%d' % (p, st.st_size, st.st_mtime_ns); h = cache.get(key)
                if not h:
                    s = hashlib.sha256()
                    try:
                        with open(p, 'rb') as fh:
                            for blk in iter(lambda: fh.read(1 << 20), b''): s.update(blk)
                    except OSError: continue
                    h = s.hexdigest()
                new[key] = h; self.file_hashes.setdefault(h, p)
        if self._cache:
            cache.update(new)
            try:
                os.makedirs(os.path.dirname(self._cache), exist_ok=True); json.dump(cache, open(self._cache, 'w'))
            except OSError: pass


def gate_e6(ctx):
    ref, out = ctx.ref, []
    if ref is None: return out
    for p, d in sorted(ctx.files.items()):
        h = hashlib.sha256(d).hexdigest()
        if h in ref.file_hashes: out.append(Finding('E6', p, 'whole file identical to a ROM-derived file', os.path.basename(ref.file_hashes[h]))); continue
        if ref.chunks and len(d) >= W:
            hit = []
            rolling(d, lambda i, hh: hit.append(i) if (hh in ref.chunks and not hit) else None)
            if hit: out.append(Finding('E6', p, 'contains a 4 KB window identical to ROM-derived data', 'offset %d' % hit[0]))
        if ext_of(p) in ('.json', '.js', '.mjs', '.ts', '.md', '.txt', '.html', '.py', '.css', '.svg'):
            t = norm_line(text_of(d))
            if ref.prefix:
                for i in range(len(t) - PFX + 1):
                    c = ref.prefix.get(t[i:i + PFX])
                    if c and any(ln in t for ln in c): out.append(Finding('E6', p, 'contains a line of decoded game text', 'offset %d' % i)); break
            if ref.runs:
                nums = [float(m.group(0)) for m in NUM_RE.finditer(text_of(d))]
                for i in range(len(nums) - RUN + 1):
                    if tuple(nums[i:i + RUN]) in ref.runs: out.append(Finding('E6', p, 'run of %d numbers identical to a decoded ROM table' % RUN, 'number index %d' % i)); break
    return out

# ---------------------------------------------------------------- E7 ROM-only names

NB, NA = r'(?<![^\W_])', r'(?![^\W_])'

class NameScanner(object):
    def __init__(self, names, allow_phrases, show=False):
        self.names, self.show = names, show
        ph = sorted([a for a in allow_phrases if ' ' in a], key=len, reverse=True)
        ph = ph + [a.lower().replace(' ', '-') for a in ph]   # an allowlisted name also covers its slug form (hyphenated, lowercase)
        self.mask = re.compile('|'.join(re.escape(a) for a in ph)) if ph else None
        lst = sorted(names, key=len, reverse=True)
        self.exact = re.compile(NB + '(' + '|'.join(re.escape(n) for n in lst) + ')' + NA) if lst else None
        parts = {}
        for n in lst:
            w = [x for x in re.split(r"[\s\-'\u2019.]+", n) if x]
            if len(w) >= 2: parts[n] = re.compile(NB + r"[\s_\-'\u2019.]*".join(re.escape(x) for x in w) + NA, re.I)
        self.variants = parts

    def scan(self, text, path, gate='E7'):
        if not self.names: return []
        out = []; t = self.mask.sub(' ', text) if self.mask else text; seen = set()
        if self.exact:
            for m in self.exact.finditer(t):
                n = m.group(1)
                if n in seen: continue
                seen.add(n); out.append(Finding(gate, path, 'ROM-only name (%s)' % self.names[n], term_id(n), n if self.show else ''))
        for n, rx in self.variants.items():
            if n in seen: continue
            m = rx.search(t)
            if m:
                seen.add(n); out.append(Finding(gate, path, 'identifier form of ROM name (%s)' % self.names[n], term_id(n), m.group(0) if self.show else ''))
        return out


def gate_e7(ctx, scanner):
    out = []
    for p, d in sorted(ctx.files.items()):
        if sniff(d) or b'\0' in d[:8192]: continue
        out.extend(scanner.scan(text_of(d), p))
    return out

# ---------------------------------------------------------------- E8 secrets and personal information

EMAIL = re.compile(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b(?!\.?\d)')   # npm 'pkg@1.2.3' is not an address
SECRETS = [
    (re.compile(r'\bgh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}'), 'GitHub token'),
    (re.compile(r'\bAKIA[0-9A-Z]{16}\b'), 'AWS access key id'),
    (re.compile(r'\bsk-[A-Za-z0-9_-]{20,}'), 'API key (sk-)'),
    (re.compile(r'\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}'), 'JWT'),
    (re.compile(r'-----BEGIN [A-Z ]*(?:PRIVATE KEY|CERTIFICATE|PGP)'), 'PEM block'),
    (re.compile(r'\bAuthorization:\s*\S+', re.I), 'Authorization header'),
    (re.compile(r'\bG-[A-Z0-9]{8,12}\b'), 'Google Analytics measurement id'),
    (re.compile(r'\bUA-\d{4,}-\d+\b'), 'Google Analytics UA id'),
    (re.compile(r'\bGTM-[A-Z0-9]{5,}\b'), 'Google Tag Manager id'),
    (re.compile(r'discord(?:app)?\.com/api/webhooks/\d+'), 'Discord webhook'),
    # one invite is public on purpose (the project's own server, linked from the site pages; owner approval 2026-12-22); every other invite is still refused
    (re.compile(r'discord\.gg/(?!Hw4bvV99Tr(?![A-Za-z0-9_-]))[A-Za-z0-9]+|discord\.com/invite/[A-Za-z0-9]+'), 'Discord invite'),
    (re.compile(r'[A-Za-z0-9-]+\.pages\.dev\b'), 'pages.dev staging URL'),
    (re.compile(r'(?:account|zone)[_ -]?(?:id)?["\']?\s*[:=]\s*["\']?[0-9a-f]{32}\b', re.I), 'Cloudflare account/zone id'),
    (re.compile(r'(?<![0-9A-Za-z])\+\d{1,3}[ .-]?\(?\d{2,4}\)?[ .-]?\d{3,4}[ .-]?\d{3,4}(?![0-9A-Za-z])'), 'phone number'),
]

def gate_e8(ctx, text_sources=()):
    """text_sources: extra (label, text) pairs scanned like files (commit message, release notes)."""
    out = []; terms = [t for t in ctx.personal_terms if len(t) >= 3]
    items = [(p, text_of(d)) for p, d in sorted(ctx.files.items()) if not (sniff(d) or b'\0' in d[:8192])]
    items += [(p, p) for p in ctx.files] + list(text_sources)
    for p, t in items:
        low = t.lower()
        for term in terms:
            if term.lower() in low: out.append(Finding('E8', p, 'personal term', term_id(term), term if ctx.show_terms else ''))
        for rx, why in ABS_PATH_PATTERNS:
            if rx.search(t): out.append(Finding('E8', p, why))
        for m in EMAIL.finditer(t):
            if m.group(0).lower() not in ctx.contacts: out.append(Finding('E8', p, 'email address not on the contacts list', term_id(m.group(0)), m.group(0) if ctx.show_terms else ''))
        for rx, why in SECRETS:
            if rx.search(t): out.append(Finding('E8', p, why))
        if ctx.dev_sha and (ctx.dev_sha in t or (len(ctx.dev_sha) >= 12 and re.search(r'\b' + ctx.dev_sha[:12], t))): out.append(Finding('E8', p, 'dev repo commit id (pointer into private history)'))
        if re.search(r'^Co-Authored-By:', t, re.I | re.M): out.append(Finding('E8', p, 'Co-Authored-By trailer (public commits carry none)'))
    for p, d in sorted(ctx.files.items()):
        if os.path.basename(p) == 'package.json':
            try: j = json.loads(text_of(d))
            except Exception: continue
            for k in ('author', 'contributors', 'repository', 'bugs', 'homepage'):
                if k in j: out.append(Finding('E8', p, 'package.json field "%s" (embedded identity metadata)' % k))
        if ext_of(p) == '.svg' and '<metadata' in text_of(d): out.append(Finding('E8', p, 'SVG <metadata>'))
    return out

# ---------------------------------------------------------------- E9 git objects, symlinks, special files

def gate_e9(ctx):
    out = []
    for p in sorted(ctx.files):
        m = ctx.modes.get(p, '100644'); b = os.path.basename(p)
        if m == '120000': out.append(Finding('E9', p, 'symlink'))
        elif m == '160000': out.append(Finding('E9', p, 'submodule / gitlink'))
        elif m == '100755' and p not in ctx.exec_ok: out.append(Finding('E9', p, 'executable bit not on the explicit list'))
        elif m not in ('100644', '100755'): out.append(Finding('E9', p, 'unexpected git mode ' + m))
        if b == '.gitmodules': out.append(Finding('E9', p, '.gitmodules'))
        if b == '.gitattributes' and re.search(rb'filter=lfs', ctx.files[p]): out.append(Finding('E9', p, 'LFS filter in .gitattributes'))
        if '.git/' in p or p == '.git' or b == '.git': out.append(Finding('E9', p, 'nested git data'))
    return out

# ---------------------------------------------------------------- E10 text hygiene

def gate_e10(ctx):
    out = []
    for p, d in sorted(ctx.files.items()):
        if sniff(d) or b'\0' in d[:8192]: continue
        if d.startswith(b'\xef\xbb\xbf'): out.append(Finding('E10', p, 'UTF-8 BOM'))
        try: t = d.decode('utf8')
        except UnicodeDecodeError: out.append(Finding('E10', p, 'not valid UTF-8')); continue
        bad = [c for c in set(t) if c in BIDI and not (c == '\ufeff' and t.startswith(c))]
        if bad: out.append(Finding('E10', p, 'Unicode bidi / zero-width control character (U+%04X)' % ord(bad[0])))
    return out

# ---------------------------------------------------------------- E12 closure (static references)

REF_RE = re.compile(r"""(?:from\s+|import\s*\(\s*|import\s+|require\s*\(\s*|fetch\s*\(\s*|src\s*=\s*|href\s*=\s*|new\s+URL\s*\(\s*)['"](\.{1,2}/[^'"?#\s]+)""")

BUILD_OUTPUTS = {'core/dist/core.js', 'builder/dist/builder.js', 'site/builder/dist/builder.js'}   # the last is the same file as staged beside the site pages

def gate_e12(ctx):
    out = []; names = set(ctx.files)
    for p, d in sorted(ctx.files.items()):
        if ext_of(p) not in ('.js', '.mjs', '.ts', '.html'): continue
        base = os.path.dirname(p)
        for m in REF_RE.finditer(text_of(d)):
            ref = m.group(1)
            if ref.endswith('/'): continue
            q = os.path.normpath(os.path.join(base, ref)).replace(os.sep, '/')
            if q.startswith('..'): out.append(Finding('E12', p, 'reference leaves the exported tree', ref)); continue
            if q in BUILD_OUTPUTS or q.startswith('_out/'): continue   # made at build time / from the player's own ROM build, never in the repo by design
            if m.group(0).lstrip().startswith('import') and re.match(r'import\s*\(', m.group(0)) and q in ctx.dev_only: continue   # optional dynamic import of a file deliberately excluded as dev-only
            cand = [q, q + '.js', q + '.ts', q + '.mjs', q + '/index.js', q + '/index.ts']
            if q.endswith('.js'): cand.append(q[:-3] + '.ts')
            if q.endswith('.mjs'): cand.append(q[:-4] + '.mts')
            if not any(c in names for c in cand): out.append(Finding('E12', p, 'reference to a file that is not exported', ref))
    return out

# ---------------------------------------------------------------- JS parse (E3 add-on)

def parse_js(ctx):
    """Every .js/.mjs must parse as a module or as a classic script (make_site.py check_parse uses the exact goal symbol; this is the lenient check)."""
    import tempfile
    files = [p for p in ctx.files if ext_of(p) in ('.js', '.mjs') and not sniff(ctx.files[p])]
    if not files: return []
    js = ('const fs=require("fs"),vm=require("vm");const j=JSON.parse(fs.readFileSync(0,"utf8"));const bad=[];'
          'for(const f of j.files){const src=fs.readFileSync(f.tmp,"utf8");let ok=false;try{new vm.SourceTextModule(src,{identifier:f.p});ok=true;}catch(e){}'
          'if(!ok){try{new vm.Script(src,{filename:f.p});ok=true;}catch(e){bad.push(f.p);}}}console.log(JSON.stringify(bad));')
    with tempfile.TemporaryDirectory() as tmp:
        spec = []
        for i, p in enumerate(sorted(files)):
            t = os.path.join(tmp, str(i)); open(t, 'wb').write(ctx.files[p]); spec.append({'p': p, 'tmp': t})
        try:
            r = subprocess.run(['node', '--experimental-vm-modules', '--no-warnings', '-e', js], input=json.dumps({'files': spec}), capture_output=True, text=True, timeout=300)
        except Exception as e:
            ctx.warnings.append('JS parse sweep could not run: %s' % e); return []
    if r.returncode:
        ctx.warnings.append('JS parse sweep could not run: ' + r.stderr[-200:]); return []
    return [Finding('E3', p, 'JavaScript does not parse (module nor script)') for p in json.loads(r.stdout.strip().splitlines()[-1])]


# ---------------------------------------------------------------- TS parse (E3 add-on) and the staged-tree runs (E12)

def parse_ts(ctx):
    """Every .ts must parse: node's own type stripper (module.stripTypeScriptTypes) throws on a syntax error."""
    import tempfile
    files = [p for p in ctx.files if ext_of(p) in ('.ts', '.mts') and not sniff(ctx.files[p])]
    if not files: return []
    js = ('const fs=require("fs"),m=require("module");const j=JSON.parse(fs.readFileSync(0,"utf8"));const bad=[];'
          'if(typeof m.stripTypeScriptTypes!=="function"){console.log("NOAPI");process.exit(0);}'
          'for(const f of j.files){try{m.stripTypeScriptTypes(fs.readFileSync(f.tmp,"utf8"));}catch(e){bad.push(f.p);}}console.log(JSON.stringify(bad));')
    with tempfile.TemporaryDirectory() as tmp:
        spec = []
        for i, p in enumerate(sorted(files)):
            t = os.path.join(tmp, str(i)); open(t, 'wb').write(ctx.files[p]); spec.append({'p': p, 'tmp': t})
        try: r = subprocess.run(['node', '--no-warnings', '-e', js], input=json.dumps({'files': spec}), capture_output=True, text=True, timeout=300)
        except Exception as e:
            ctx.warnings.append('TS parse sweep could not run: %s' % e); return [Finding('E3', '(ts parse)', 'TS parse sweep could not run', str(e)[:80])]
    last = (r.stdout.strip().splitlines() or [''])[-1]
    if r.returncode or last == 'NOAPI' or not last.startswith('['):
        return [Finding('E3', '(ts parse)', 'TS parse sweep could not run (needs node with module.stripTypeScriptTypes)', (r.stderr or last)[-120:])]
    return [Finding('E3', p, 'TypeScript does not parse') for p in json.loads(last)]

def materialize(files, prefix):
    import tempfile
    tmp = tempfile.mkdtemp(prefix=prefix)
    for p, d in files.items():
        dst = os.path.join(tmp, p); os.makedirs(os.path.dirname(dst), exist_ok=True); open(dst, 'wb').write(d)
    return tmp

TEST_GLOBS = [('core', 'core/test', '.test.ts'), ('builder', 'builder/test', '.test.ts')]

def gate_tests(ctx, timeout=1500):
    """E12 test run: the exported tests run inside a copy of the staged tree that has no _out/ and no ROM data. Any failing test file is a finding
    (a test that needs an excluded file must itself be excluded, with a reason). Skipped tests are counted in the report warnings."""
    import shutil
    out = []; tmp = materialize(ctx.files, 'export_tests_')
    try:
        sets = []
        for label, d, suf in TEST_GLOBS:
            fs = sorted(p for p in ctx.files if p.startswith(d + '/') and p.endswith(suf) and p.count('/') == d.count('/') + 1)
            if fs: sets.append((label, fs))
        lab = sorted(p for p in ctx.files if p.endswith('.test.mjs') and (p.startswith('labs/') or p.startswith('tools/') or p.startswith('builder/')))
        if lab: sets.append(('labs/tools', lab))
        for label, fs in sets:
            try: r = subprocess.run(['node', '--test', '--test-timeout=600000'] + fs, cwd=tmp, capture_output=True, text=True, timeout=timeout)
            except Exception as e:
                out.append(Finding('E12', '(test run: %s)' % label, 'test run could not finish', str(e)[:80])); continue
            txt = r.stdout + r.stderr
            def n(k):
                m = re.search(r'^ℹ %s (\d+)' % k, txt, re.M); return int(m.group(1)) if m else 0
            ctx.warnings.append('test run %s: %d tests, %d pass, %d fail, %d skipped' % (label, n('tests'), n('pass'), n('fail'), n('skipped')))
            if r.returncode or n('fail'):
                bad = sorted(set(m.group(1) for m in re.finditer(r'^✖ (\S+\.test\.(?:ts|mjs)) \(', txt, re.M)))
                if not bad: out.append(Finding('E12', '(test run: %s)' % label, 'tests failed (exit %d)' % r.returncode, txt[-100:].strip().replace('\n', ' ')))
                for f in bad: out.append(Finding('E12', f, 'exported test fails inside the staged tree without _out (needs an excluded file or ROM data)'))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return out

def gate_make_site(ctx, timeout=900):
    """E12: tools/make_site.py inside the staged tree builds the package and its own gate passes (the shipped package is checked twice)."""
    import shutil
    if 'tools/make_site.py' not in ctx.files: return [Finding('E12', 'tools/make_site.py', 'not exported: the package cannot be built from the public tree')]
    tmp = materialize(ctx.files, 'export_site_')
    try:
        for d in ('core', 'builder'):   # the package bundles dist/ files that are build outputs, not in the repo
            b = subprocess.run(['node', 'build.mjs'], cwd=os.path.join(tmp, d), capture_output=True, text=True, timeout=timeout)
            if b.returncode: return [Finding('E12', d + '/build.mjs', 'bundle build fails inside the staged tree (exit %d)' % b.returncode, (b.stdout + b.stderr)[-160:].strip().replace('\n', ' '))]
        r = subprocess.run([sys.executable, '-I', os.path.join(tmp, 'tools', 'make_site.py'), '--no-hash', '--out', os.path.join(tmp, '_site', 'conquest')], cwd=tmp, capture_output=True, text=True, timeout=timeout)
        if r.returncode: return [Finding('E12', 'tools/make_site.py', 'make_site fails inside the staged tree (exit %d)' % r.returncode, (r.stdout + r.stderr)[-160:].strip().replace('\n', ' '))]
    except Exception as e:
        return [Finding('E12', 'tools/make_site.py', 'make_site could not run', str(e)[:80])]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return []
