#!/usr/bin/env python3
"""Package the test deployment: an ALLOWLIST copy of code only -> _site/conquest/ (git-ignored).

Usage: python3 tools/make_site.py [--out _site/conquest] [--no-hash] [--three DIR]

What goes in: the shell pages (site/), the singleplayer + skirmish + viewer + shared lab code, fx/, the core build
(core/dist/core.js), the builder build (builder/dist/builder.js) and three.js (vendored, MIT) so the page loads
nothing from other sites. Nothing is ever read from _out/ _rom/ _ref/ _emu/ (docs/LEGAL.md, docs/DEPLOY.md).
Build the bundles first:  (cd core && npm run build) && (cd builder && node build.mjs)

The LEAK CHECK fails the build (exit 1, output removed) if a packaged file
  - sits under _out / _rom / _ref / _emu / out, or has a name starting with '_' or '.' (GitHub Pages / Jekyll would drop it)
  - is not one of the code extensions, or is a binary / large file not on the explicit allowlist below
  - has the same SHA-256 as any file under _out/ or _rom/ (when present), or contains a long text line of the decoded MSG text
  - imports a relative file that is not in the package (a lab needing an unpackaged file is an error)
"""
import argparse, fnmatch, glob, hashlib, json, os, posixpath, re, shutil, subprocess, sys, tempfile, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FORBIDDEN_DIRS = {'_out', '_rom', '_ref', '_emu', 'out'}
CODE_EXT = {'.svg', '.html', '.js', '.mjs', '.css', '.json', '.txt', '.md'}
MAX_CODE = 600 * 1024                       # a code / json file over this needs an explicit entry in BIG_OK
BIG_OK = {'vendor/three/build/three.module.js': 2 * 1024 * 1024, 'builder/dist/builder.js': 1024 * 1024}
# Owner's hand-drawn logo, derived by resize/crop/pad only (tools/make_brand_assets.py, assets-provenance.json). Pinned by SHA-256 of the exact bytes:
# a file at one of these paths with other bytes fails, and any other binary is still rejected.
BRAND_PINNED = {
    'favicon.ico': '788cf701179f52446449cb74683533eec12967b1737d69ac546b9f509e2593e7',
    'favicon-16.png': 'c2b5bfabe552592efb83419bc729a79d5cb5d91b7b7e4653c5bbb413d2960889',
    'favicon-32.png': 'f9a8e317314cc477d38c1a27dc35f2bc96c096bb57981a06c762228c666c09b4',
    'apple-touch-icon.png': '709a3f7e82e66bd60b760d05fffbd21c09b97054b89a1ea2309bd0d68269e3f0',
    'icon-192.png': '583248d2ac2f67a101c51bf6f506438dcf522e813f9340b48f6610b518a12082',
    'icon-512.png': 'f16b9d5cce17eb66e61b3c07e08e72e6383c70763d87f032836f242801f324b3',
    'social-card-1200x630.png': '89b80a4816bbc1c561916ef4252aac0471508f8b3d077ae44f914275ddb817f5',
}
BINARY_OK = set()                           # explicit non-ROM binaries (path -> allowed); none yet: images and audio only ship through the provenance manifest (tools/export_provenance.json)
def default_site_repo():
    """Where --publish writes: $CONQUEST_SITE_REPO, else "site_repo" in the git-ignored tools/site_local.json (example: tools/site_local.example.json), else none (--site-repo then required)."""
    if os.environ.get('CONQUEST_SITE_REPO'):
        return os.environ['CONQUEST_SITE_REPO']
    try:
        return json.load(open(os.path.join(ROOT, 'tools', 'site_local.json'), encoding='utf8')).get('site_repo')
    except (OSError, ValueError):
        return None
SITE_REPO = default_site_repo()
THREE_VERSION = '0.160.0'
CDN = 'https://cdn.jsdelivr.net/npm/three@' + THREE_VERSION + '/'

# ---- scope: ONLY what a player needs. The package is the IMPORT GRAPH of the entries below (static + dynamic imports, <script src>,
# <link href>, iframe / new URL / fetch literals that are relative file paths), not whole folders. Anything not reachable is not copied. ----
ENTRIES = ['labs/singleplayer/index.html', 'core/dist/core.js', 'builder/dist/builder.js']   # the SP page pulls the battle page (skirmish/index.html?run=1) in through an iframe literal
SHELL_FILES = ['index.html', 'start.html', 'start.js', 'sw.js', 'shell.js', 'shell.css', 'LICENSE.txt', 'favicon.ico', 'favicon-16.png', 'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'social-card-1200x630.png']                              # site/* -> package root
# a reachable file that is a dev tool: never packaged, its referrer's link will 404 (printed). Reaching one by accident = visible, not silent.
DEV_ONLY = ['labs/index.html', 'labs/index.js', 'labs/restart.html', 'labs/draft/*', 'labs/build/*', 'labs/viewer/index.html', 'labs/shared/gallery*', 'labs/shared/propmock*',
            'labs/singleplayer/maplab.html', 'labs/singleplayer/maplab.js', 'labs/singleplayer/backdrops.html', 'labs/singleplayer/e2e*.js', 'labs/skirmish/*mock*', 'labs/skirmish/speedcheck.js', 'labs/singleplayer/stress.js', 'labs/skirmish/statuslab.js', 'labs/skirmish/clarity.js', 'labs/viewer/clarity-test.js', 'labs/dsui/*']
EXTRA_REACHABLE = [      # files loaded through a non-literal URL; each entry needs a comment saying who loads it
    'data/design/gender.json',                 # labs/dex/data.js build(): j(DD + 'gender.json') (authored gender ratios, PokeAPI facts; no ROM text)
    'data/design/evolution_enemy_levels.json', # labs/dex/data.js build(): j(DD + 'evolution_enemy_levels.json') (authored enemy evolution levels; no ROM text)
    'data/design/move_effects.json',   # labs/skirmish/levelsbattle.js loadLevelsPack: j(base + 'data/design/move_effects.json') (effect template per early move; ids only). Missing = a 404 in the battle (errorbox) and no effects on new moves.
    'data/design/map_grounds.json',            # labs/shared/genenv.js loadGenEnv: DD + 'map_grounds.json' (generated arenas: ground kinds per tile family; authored ids / numbers, no ROM text; docs/GENERATOR_INTEGRATION.md)
    'data/design/feature_themes.json',         # labs/shared/genenv.js loadGenEnv: DD + 'feature_themes.json' (authored feature themes per arena theme; ids only)
    'data/design/map_props.json',              # labs/shared/genenv.js loadGenEnv: DD + 'map_props.json' (authored prop tile lists; ids only)
    'data/design/map_originals.json',          # labs/shared/mapsetup.js initMaps: base + 'data/design/map_originals.json' (the arena review decisions: map ids -> pool; ids only)
    'data/design/map_structure_chunks.json',   # labs/shared/genenv.js loadGenEnv: DD + 'map_structure_chunks.json' (structure chunk boxes per source arena; ids and numbers; shipped 2026-12-07 with the game's structures; the structure LAB pages stay dev-only)
    'data/design/map_structure_rules.json',    # labs/shared/genenv.js loadGenEnv: DD + 'map_structure_rules.json' (per structure kind: themes, board size, rate; ids and numbers)
]
# `_out/design/NAME.json` files a shipped page asks for that the in-browser builder does NOT produce; each is optional in the loader (init.optional, no reporter noise) and has a 'data missing' state.
OUT_OPTIONAL = {}   # none now: the Dex items / warriors tabs read design/items_rom.json and design/warriors_rom.json, produced by the in-browser builder (builder/src/design.ts)
# static fetch targets that are knowingly not in the package (pattern: package path of the resolved target); a runtime fallback handles each. Keep empty unless a reason is written here.
FETCH_OK = ['game/singleplayer/stress.js', 'game/skirmish/statuslab.js', 'game/skirmish/clarity.js']   # dev-only dynamic imports behind ?stress= / ?statuslab= / ?test=clarity (labs/*/main.js); never run in normal play
# data/design names that a shipped file only MENTIONS in a text string (never fetches); the structure lab pages (labs/mapbuilder/structure_rules.html, structure_chunks.html) that edit them are dev-only and not packaged; the two data files themselves ship since 2026-12-07 (the game's structures, user decision).
MENTION_ONLY = {('game/mapbuilder/structrules.js', 'map_structure_chunks.json')}
PREFIX_MAP = (('labs/', 'game/'),)   # package path of a repo path (all references are relative, so renaming a whole prefix is safe)
MINIFY = True            # esbuild whitespace + syntax only: drops every comment, keeps names (see docs/DEPLOY.md)


def die(msg):
    print('make_site: FAILED: ' + msg, file=sys.stderr)
    sys.exit(1)


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for c in iter(lambda: f.read(1 << 20), b''):
            h.update(c)
    return h.hexdigest()


def excluded(name, pats):
    return any(fnmatch.fnmatch(name, p) for p in pats)


REF_PATS = [re.compile(r"""(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]"""),
            re.compile(r"""<(?:script|link|iframe|img)[^>]+(?:src|href)=['"]([^'":]+\.(?:js|css|json|html)[^'"]*)['"]"""),
            re.compile(r"""['"`](\.{1,2}/[^'"`$\s]+\.(?:js|mjs|css|json|html)(?:\?[^'"`]*)?)['"`]"""),
            re.compile(r"""new URL\(\s*['"](\.?/?[^'"]+)['"]\s*,\s*import\.meta\.url""")]


STATIC_IMPORT = re.compile(r"""^\s*(?:import|export)\b[^'"();]*?\bfrom\s*['"](\.{1,2}/[^'"]+)['"]|^\s*import\s*['"](\.{1,2}/[^'"]+)['"]""", re.M)


def refs_of(path, text):
    """Repo-relative paths a file refers to (virtual _out/ data URLs excluded). Comments are not parsed away: a path-like string in a comment can only add a file, and the reachable list is printed."""
    out = []
    if path.endswith(('.js', '.mjs')):   # whole-line // comments (a doc line like "import '../x.js'") are not references
        text = '\n'.join('' if l.lstrip().startswith('//') else l for l in text.split('\n'))
    for i, pat in enumerate(REF_PATS):
        for m in pat.finditer(text):
            ref = m.group(1).split('?')[0].split('#')[0]
            if '${' in ref or ref.startswith(('http', '/', 'data:')) or ref.endswith('/'):   # a trailing / is a base URL (new URL('../../', import.meta.url)), not a file
                continue
            tgt = os.path.normpath(os.path.join(os.path.dirname(path), ref)).replace(os.sep, '/')
            if '_out/' in tgt or tgt.startswith('..'):
                continue
            out.append((tgt, i != 2))   # generic string literals (pattern 2) may be data URLs relative to a runtime root (`${root}../data/...`): ignored when no such file
    return out


def collect():
    reach, queue, dev, dangling, static_dev = {}, [(e, True) for e in ENTRIES + EXTRA_REACHABLE], set(), [], []
    while queue:
        path, strict = queue.pop()
        if path in reach or path in dev:
            continue
        if any(fnmatch.fnmatch(path, p) for p in DEV_ONLY):
            dev.add(path)
            continue
        src = os.path.join(ROOT, path)
        if not os.path.isfile(src):
            if strict:
                dangling.append(path)
            continue
        reach[path] = src
        if path.endswith(('.js', '.mjs', '.html', '.css')):
            text = open(src, encoding='utf8', errors='replace').read()
            queue.extend(refs_of(path, text))
            if path.endswith(('.js', '.mjs')):   # a STATIC import (top-level `import ... from` / `export ... from`) of a dev-only file would break the shipped page at load
                for m in STATIC_IMPORT.finditer(text):
                    tgt = os.path.normpath(os.path.join(os.path.dirname(path), m.group(1) or m.group(2))).replace(os.sep, '/')
                    if any(fnmatch.fnmatch(tgt, p) for p in DEV_ONLY):
                        static_dev.append('%s statically imports dev-only %s' % (path, tgt))
    expected = sorted(d for d in dev if package_path(d) in FETCH_OK)
    surprise = sorted(d for d in dev if package_path(d) not in FETCH_OK)
    if expected:
        print('make_site: dev-only, loaded only by dynamic import behind a query flag (expected, in FETCH_OK): ' + ', '.join(expected))
    if surprise:
        print('make_site: WARNING dev-only files referenced but NOT packaged and NOT in FETCH_OK (their links 404 in the package): ' + ', '.join(surprise))
    return reach, dangling + static_dev


def package_path(path):
    for a, b in PREFIX_MAP:
        if path.startswith(a):
            return b + path[len(a):]
    return path


def vendor_three(dest_files, three_dir):
    """Copy the three.js modules the labs import (build + addons and their relative imports) into vendor/three/."""
    if not three_dir:
        three_dir = os.path.join(ROOT, '_site', '_cache', 'three-' + THREE_VERSION)   # git-ignored cache, never packaged as a path
    pkg = os.path.join(three_dir, 'package')
    if not os.path.isdir(pkg):
        os.makedirs(three_dir, exist_ok=True)
        print('make_site: fetching three@' + THREE_VERSION + ' with npm pack (once)')
        try:
            tgz = subprocess.run(['npm', 'pack', 'three@' + THREE_VERSION, '--silent'], cwd=three_dir, check=True, capture_output=True, text=True).stdout.strip().splitlines()[-1]
            subprocess.run(['tar', 'xzf', tgz], cwd=three_dir, check=True)
        except Exception as e:
            die('could not get three.js (' + str(e) + '); pass --three <dir containing package/>')
    need = ['build/three.module.js', 'LICENSE']
    seen = set()
    addon_re = re.compile(r"from\s+'three/addons/([^']+)'|import\('three/addons/([^']+)'\)")
    rel_re = re.compile(r"from\s+'(\.[^']+)'")

    def add_addon(rel):
        p = 'examples/jsm/' + rel
        if p in seen:
            return
        seen.add(p)
        src = os.path.join(pkg, p)
        if not os.path.exists(src):
            die('three addon not found: ' + p)
        need.append(p)
        for m in rel_re.finditer(open(src, encoding='utf8').read()):
            add_addon(os.path.normpath(os.path.join(os.path.dirname(rel), m.group(1))))
    for path in dest_files:
        if path.endswith(('.js', '.html')):
            for m in addon_re.finditer(open(dest_files[path], encoding='utf8', errors='replace').read()):
                add_addon(m.group(1) or m.group(2))
    for p in need:
        dest_files['vendor/three/' + (p + '.txt' if p == 'LICENSE' else p)] = os.path.join(pkg, p)


GA_ID = ''   # no analytics ships; kept as an empty constant only because the gate below references it
HEAD_SNIPPET = """<meta name="robots" content="noindex, nofollow">
"""
PAGE_TITLES = {'game/singleplayer/index.html': 'Conquest (single-player)', 'game/skirmish/index.html': 'Conquest (battle)'}


UNMAPPED_REF = re.compile(r"""(['"`])((?:\.{1,2}/)+)((?:labs)/[^'"`$\s]+)\1""")


def remap_refs(path, data):
    """PREFIX_MAP renames labs/ -> game/ in the package, so a file that stays outside the renamed prefix (fx/, core/, site/) and refers to labs/... by a relative literal
    (fx/atmosphere.js imports ../labs/shared/battlesky.js) would 404 in the package. Rewrite those literals to the package path. Files inside the prefix keep their relative links."""
    if any(path.startswith(b) for _, b in PREFIX_MAP) or not path.endswith(('.js', '.mjs', '.html')):
        return data
    def fix(m):
        tgt = os.path.normpath(os.path.join(os.path.dirname(path), m.group(2) + m.group(3)))
        if tgt.startswith('..') or not tgt.startswith('labs/'):
            return m.group(0)
        rel = os.path.relpath(package_path(tgt), os.path.dirname(path) or '.').replace(os.sep, '/')
        return m.group(1) + (rel if rel.startswith('.') else './' + rel) + m.group(1)
    return UNMAPPED_REF.sub(fix, data)


def transform(path, data):
    """Transforms: (1) the CDN import map of the skirmish page points at the vendored three.js; (2) game pages (not the shell pages, which carry
    their own snippet) get the noindex meta (no analytics of any kind ships)."""
    data = remap_refs(path, data)
    if path.endswith('.html') and 'noindex' not in data and '<head' in data:
        snip = HEAD_SNIPPET
        data = re.sub(r'(<head[^>]*>)', lambda m: m.group(1) + '\n' + snip, data, count=1)
    if path.endswith('.html') and CDN in data:
        depth = path.count('/')
        data = data.replace(CDN + 'build/three.module.js', '../' * depth + 'vendor/three/build/three.module.js')
        data = data.replace(CDN + 'examples/jsm/', '../' * depth + 'vendor/three/examples/jsm/')
    return data


def write_third_party(files):
    """THIRD_PARTY_LICENSES.txt, generated from the license files that are actually packaged (docs/LEGAL.md). A shipped third-party tree with no license file here fails the build."""
    lic = files.get('vendor/three/LICENSE.txt')
    if not lic:
        die('vendor/three/LICENSE.txt missing from the package')
    others = sorted({p.split('/')[1] for p in files if p.startswith('vendor/') and p.count('/') > 1} - {'three'})
    if others:
        die('vendored library without a license entry in THIRD_PARTY_LICENSES: ' + ', '.join(others))
    body = ('Third-party code served with this site. The project\'s own code is under the Unlicense (LICENSE.txt); that does not cover the components below.\n\n'
            'three.js ' + THREE_VERSION + ' (including its examples/jsm add-ons) - MIT License - https://threejs.org\n'
            'Files: vendor/three/\n\n' + open(lic, encoding='utf8').read().strip() + '\n\n'
            'PokeAPI data - BSD 3-Clause License - https://github.com/PokeAPI/pokeapi\n'
            'Facts and numbers only (Generation V stats, move facts, learnsets, gender ratios) derived from the PokeAPI data CSVs (data/v2/csv, retrieved 2026-11), embedded in the game data of this site. Not endorsed by PokeAPI. Pokemon data belongs to its rights holders.\n\n'
            + open(os.path.join(ROOT, 'docs', 'third_party', 'POKEAPI_LICENSE.txt'), encoding='utf8').read().strip() + '\n')
    dst = os.path.join(ROOT, '_site', '_cache', 'THIRD_PARTY_LICENSES.txt')
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    open(dst, 'w', encoding='utf8').write(body)
    return dst


def check_shell_links(items):
    """Every relative link on the shell pages (href / src, without fragment) must be a packaged file."""
    probs = []
    for p in ('index.html', 'start.html'):
        s = items[p].decode('utf8')
        for m in re.finditer(r'(?:href|src)="([^"#:?]+)(?:#[^"]*)?"', s):
            if m.group(1) not in items:
                probs.append('%s links to a file that is not in the package: %s' % (p, m.group(1)))
    return probs


def esbuild_bin():
    d = os.path.join(ROOT, '_site', '_cache', 'esbuild')
    bin_ = os.path.join(d, 'node_modules', '.bin', 'esbuild')
    if not os.path.exists(bin_):
        os.makedirs(d, exist_ok=True)
        print('make_site: installing esbuild@0.24.0 (once)')
        subprocess.run(['npm', 'install', '--prefix', d, 'esbuild@0.24.0', '--silent', '--no-audit', '--no-fund'], check=True)
    return bin_


def classic_scripts(items):
    """Package paths of every JS file the packaged pages load as a CLASSIC script (<script src> without type=module) plus importScripts targets of a classic worker.
    esbuild must not turn these into ES modules: with --format=esm a file carrying a CommonJS test hook
    (`module.exports`) gets wrapped in __commonJS and ends in `export default`, a SyntaxError for a classic <script> (live bug, build 20261130.1941)."""
    out = set()   # sw.js is a MODULE worker (static import of builder.js)
    for p, d in items.items():
        if p.endswith('.html'):
            for tag in re.finditer(r'<script\b([^>]*)>', d.decode('utf8', errors='ignore'), re.I):
                attrs = tag.group(1)
                m = re.search(r"""\bsrc=["']([^"'?#]+)""", attrs)
                if m and 'module' not in attrs and not re.match(r'(https?:)?//', m.group(1)):
                    out.add(posixpath.normpath(posixpath.join(posixpath.dirname(p), m.group(1))))
        if p == 'sw.js' or p.endswith('/sw.js'):
            for m in re.finditer(r"importScripts\(([^)]*)\)", d.decode('utf8', errors='ignore')):
                for u in re.findall(r"""["']([^"']+)["']""", m.group(1)):
                    out.add(posixpath.normpath(posixpath.join(posixpath.dirname(p), u)))
    return out


def minify_js(items):
    """Whitespace + syntax minify (no renaming, no bundling): comments and layout go, every identifier, export and string stays.
    Modules are emitted with --format=esm; classic scripts get NO --format (esbuild then leaves the file a plain script, no wrapper)."""
    classic = classic_scripts(items)
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, 'in'), os.path.join(tmp, 'out')
        names = [p for p in items if p.endswith('.js') and not p.startswith('vendor/')]
        for n in names:
            os.makedirs(os.path.dirname(os.path.join(src, n)), exist_ok=True)
            open(os.path.join(src, n), 'wb').write(items[n])
        for group, fmt in (([n for n in names if n not in classic], ['--format=esm']), ([n for n in names if n in classic], [])):
            if not group:
                continue
            r = subprocess.run([esbuild_bin(), *[os.path.join(src, n) for n in group], '--outdir=' + dst, '--outbase=' + src, *fmt,
                                '--minify-whitespace', '--minify-syntax', '--legal-comments=none', '--log-level=warning'], capture_output=True, text=True)
            if r.returncode:
                die('esbuild failed: ' + r.stderr[-800:])
        for n in names:
            items[n] = open(os.path.join(dst, n), 'rb').read()


def check_parse(items):
    """Parse sweep of ALL shipped JS with the right goal symbol: classic scripts (see classic_scripts) as scripts, everything else as modules.
    Fails the build on any syntax error, and on import/export in a classic script (what broke errorbox.js live)."""
    classic = classic_scripts(items)
    files = [p for p in items if p.endswith(('.js', '.mjs'))]
    js = ('const fs=require("fs"),vm=require("vm");const j=JSON.parse(fs.readFileSync(0,"utf8"));const bad=[];'
          'for(const f of j.files){const src=fs.readFileSync(f.tmp,"utf8");try{if(f.classic){new vm.Script(src,{filename:f.p});}'
          'else{new vm.SourceTextModule(src,{identifier:f.p});}}catch(e){bad.push(f.p+": "+String(e.message).slice(0,160));}}'
          'console.log(JSON.stringify(bad));')
    with tempfile.TemporaryDirectory() as tmp:
        spec = []
        for i, p in enumerate(files):
            t = os.path.join(tmp, str(i))
            open(t, 'wb').write(items[p])
            spec.append({'p': p, 'tmp': t, 'classic': p in classic})
        r = subprocess.run(['node', '--experimental-vm-modules', '--no-warnings', '-e', js], input=json.dumps({'files': spec}), capture_output=True, text=True)
        if r.returncode:
            return ['parse sweep could not run: ' + r.stderr[-300:]]
        return ['does not parse (%s): %s' % ('classic script' if x.split(':')[0] in classic else 'module', x) for x in json.loads(r.stdout.strip().splitlines()[-1])]


def load_reference_hashes():
    hashes, lines = {}, set()
    for d in ('_out', '_rom'):
        base = os.path.join(ROOT, d)
        for dp, dn, fn in os.walk(base):
            if d == '_out' and dp == base: dn[:] = [x for x in dn if x != 'export']   # the export tool's own staging copies (made from git) are never ROM-derived
            for f in fn:
                p = os.path.join(dp, f)
                try:
                    if os.path.getsize(p) > 0:
                        hashes.setdefault(sha(p), os.path.relpath(p, ROOT))
                except OSError:
                    pass
    for p in glob.glob(os.path.join(ROOT, '_out', 'text', '*.txt')):
        for ln in open(p, encoding='utf8', errors='replace'):
            ln = ln.strip()
            if len(ln) >= 28:
                lines.add(ln)
    return hashes, lines


def page_meta_problems(path, html):
    """og:* and twitter:* meta tags are allowed (social card); canonical links are not."""
    return ['canonical tag in ' + path] if re.search(r'rel="canonical"', html) else []


def leak_check(items, do_hash):
    """items: {pkgpath: bytes}. Returns a list of problems."""
    problems = []
    for path, data in items.items():
        parts = path.split('/')
        if any(p in FORBIDDEN_DIRS for p in parts[:-1]) or parts[0] in FORBIDDEN_DIRS:
            problems.append('forbidden folder in path: ' + path)
        if any(p.startswith(('_', '.')) for p in parts):
            problems.append('name starts with _ or . (GitHub Pages would drop it): ' + path)
        ext = os.path.splitext(path)[1].lower()
        pinned = path in BRAND_PINNED
        if pinned and hashlib.sha256(data).hexdigest() != BRAND_PINNED[path]:
            problems.append('brand file differs from its pinned SHA-256: ' + path)
        if path not in BINARY_OK and not pinned and ext not in CODE_EXT:
            problems.append('not a code file type and not on the binary allowlist: ' + path)
        if path not in BINARY_OK and not pinned and (b'\0' in data[:4096] and ext in CODE_EXT):
            problems.append('binary content in a code-type file: ' + path)
        if len(data) > BIG_OK.get(path, MAX_CODE):
            problems.append('file larger than allowed (%d bytes): %s' % (len(data), path))
        t = data.decode('utf8', errors='ignore')
        if '/Us' + 'ers/' in t or '/Docu' + 'ments/GitHub' in t:
            problems.append('local absolute path inside: ' + path)
    if do_hash:
        hashes, lines = load_reference_hashes()
        print('make_site: leak check against %d ROM-derived file hashes, %d text lines' % (len(hashes), len(lines)))
        for path, data in items.items():
            h = hashlib.sha256(data).hexdigest()
            if h in hashes:
                problems.append('identical bytes to ' + hashes[h] + ': ' + path)
            if lines and path.endswith(('.json', '.js', '.html', '.txt', '.md')):
                t = data.decode('utf8', errors='ignore')
                hit = next((ln for ln in lines if ln in t), None)   # a whole decoded MSG line appearing anywhere in the file
                if hit:
                    problems.append('contains a line of decoded game text (' + hit[:40] + '...): ' + path)
    return problems


STATIC_REF = re.compile(r"""['"`]((?:\.{1,2}/)*(?:data/design/)[A-Za-z0-9_.\-]+\.json|(?:\.{1,2}/)+[A-Za-z0-9_./\-]+\.(?:json|js|mjs|css|html|svg|txt))(?:\?[^'"`]*)?['"`]""")


def check_static_fetches(items):
    """Regression check (a missing file only shows as a 404 on the live site): scan the SHIPPED js / html for static fetch / import / asset targets and require each to be in the package.
    (1) any 'data/design/NAME.json' literal, whatever the base variable (levelsbattle.js builds base + 'data/design/...'): the package must hold data/design/NAME.json.
    (2) any relative literal ('./x', '../x') ending in a code / data extension, resolved from the file's folder: must be in the package, unless it names _out/ (served from the local data pack
    by the service worker), is a template (${...}) or is listed in FETCH_OK. Returns problems."""
    problems = []
    for path, data in sorted(items.items()):
        if not path.endswith(('.js', '.mjs', '.html')) or path.startswith('vendor/'):
            continue
        t = data.decode('utf8', errors='ignore')
        for m in STATIC_REF.finditer(t):
            ref = m.group(1)
            if '${' in ref or '_out/' in ref or 'data/decoded/' in ref:   # data/decoded is only ever reached as <_out/viewer root>../data/decoded (the local pack)
                continue
            if ref.startswith('data/design/') or '/data/design/' in ref:
                tgt = 'data/design/' + ref.rsplit('/', 1)[1]
            else:
                tgt = os.path.normpath(os.path.join(os.path.dirname(path), ref)).replace(os.sep, '/')
                if tgt.startswith('..') or ref.startswith('/'):
                    continue
            if tgt not in items and tgt not in FETCH_OK:
                problems.append('static fetch target not in the package: %s (referenced by %s as %s)' % (tgt, path, ref))
    return problems


def builder_design_names():
    """`_out/design/NAME.json` files the pack serves: the names of builder/src/serve.ts's design/ route (resolveOut) that builder/src/design.ts really emits."""
    sv = open(os.path.join(ROOT, 'builder', 'src', 'serve.ts'), encoding='utf8').read()
    m = re.search(r"\^design\\/\(([A-Za-z0-9_|]+)\)\\\.json", sv)
    served = set(m.group(1).split('|')) if m else set()
    de = open(os.path.join(ROOT, 'builder', 'src', 'design.ts'), encoding='utf8').read()
    emitted = set(re.findall(r"\[\s*'([a-z_0-9]+)'\s*,", de[de.index('export async function buildDesign'):]))
    return served & emitted, served, emitted


TOP_OUT_OK = set()   # top-level `_out/NAME.json` literals a shipped page may request (none: the packaged site serves no top-level _out/ files; a dev-only probe must be guarded, see labs/shared/errorbox.js)


def check_top_level_out(items):
    """The live 404 of `_out/manifest.json` (errorbox.js: base + '_out/manifest.json'): a shipped file requests a top-level `_out/NAME.json` that the package does not contain."""
    problems = []
    for path, data in sorted(items.items()):
        if not path.endswith(('.js', '.mjs', '.html')) or path.startswith('vendor/') or path.startswith('builder/'):
            continue
        for m in re.finditer(r"""['"`]_out/([A-Za-z0-9_]+\.json)['"`]""", data.decode('utf8', errors='ignore')):
            if m.group(1) not in TOP_OUT_OK and '_out/' + m.group(1) not in items and 'packaged' not in data.decode('utf8', errors='ignore'):
                problems.append('top-level _out/%s requested by %s is not in the package (guard it like errorbox.js "packaged" or add it to TOP_OUT_OK)' % (m.group(1), path))
    return problems


def check_dynamic_design(items):
    """Dynamic paths the literal scan cannot see (the live 404s of build 20261123.1431: DD + 'gender.json', OUT + 'moves_rom.json'). In every shipped file that mentions 'data/design/' or '_out/design/':
    (a) variables bound to those prefixes (DD = ROOT + 'data/design/') and every `VAR + 'name.json'` / `'.../data/design/' + name` literal use; (b) arrays of 2+ bare '*.json' names.
    data/design names must be in the package; _out/design names must be produced by the builder (builder_design_names) or listed in OUT_OPTIONAL."""
    problems = []
    ok_out, served, emitted = builder_design_names()
    if not ok_out:
        return ['builder design file list not found (serve.ts / design.ts format changed?): fix builder_design_names in tools/make_site.py']
    if served != emitted:
        problems.append('builder serve.ts design/ route and design.ts output differ: only-served=%s only-emitted=%s' % (sorted(served - emitted), sorted(emitted - served)))
    repo_dd = {f for f in os.listdir(os.path.join(ROOT, 'data', 'design')) if f.endswith('.json')}
    def judge(kind, name, path):
        if kind == 'data':
            if (path, name) in MENTION_ONLY:
                return
            if 'data/design/' + name not in items:
                problems.append('dynamic data/design/%s requested by %s is not in the package' % (name, path))
        elif name[:-5] not in ok_out and name not in OUT_OPTIONAL:
            problems.append('_out/design/%s requested by %s is neither built by the builder nor in OUT_OPTIONAL' % (name, path))
    for path, data in sorted(items.items()):
        if not path.endswith(('.js', '.mjs', '.html')) or path.startswith('vendor/') or path.startswith('builder/'):
            continue
        t = data.decode('utf8', errors='ignore')
        if 'data/design/' not in t and '_out/design/' not in t:
            continue
        for kind, mark in (('data', 'data/design/'), ('out', '_out/design/')):
            for m in re.finditer(r"""(?:^|[\s,;(])(?:const|let|var)?\s*(\w+)\s*=\s*[\w.$+\s()]*?['"`][^'"`]*%s['"`]""" % re.escape(mark), t):
                var = m.group(1)
                for u in re.finditer(r"""\b%s\s*\+\s*['"`]([A-Za-z0-9_]+\.json)['"`]""" % re.escape(var), t):
                    judge(kind, u.group(1), path)
            for u in re.finditer(r"""%s([A-Za-z0-9_]+\.json)""" % re.escape(mark), t):
                judge(kind, u.group(1), path)
        for arr in re.finditer(r"""\[\s*((?:['"][A-Za-z0-9_]+\.json['"]\s*,\s*)+['"][A-Za-z0-9_]+\.json['"])\s*\]""", t):
            for n in re.findall(r"""['"]([A-Za-z0-9_]+\.json)['"]""", arr.group(1)):
                if n in repo_dd and 'data/design/' + n not in items and n not in OUT_OPTIONAL:
                    problems.append('array of file names in %s names data/design/%s which is not in the package (move it to the pack or ship it)' % (path, n))
    return problems


def git(*a):
    try:
        return subprocess.run(['git', '-C', ROOT, *a], capture_output=True, text=True).stdout.strip()
    except Exception:
        return ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(ROOT, '_site', 'conquest'))
    ap.add_argument('--no-hash', action='store_true', help='skip the hash leak check (only for machines without _out/; the build says so loudly)')
    ap.add_argument('--list', action='store_true', help='print the package file list with sizes')
    ap.add_argument('--publish', action='store_true', help='after a passing build, copy _site/conquest/ into <site repo>/conquest/ (never commits or pushes there)')
    ap.add_argument('--dry-run', action='store_true', help='with --publish: only report what would change in the site repo')
    ap.add_argument('--site-repo', default=SITE_REPO, help='the GitHub Pages repo checkout (default: $CONQUEST_SITE_REPO or tools/site_local.json, see tools/site_local.example.json); the package goes to <it>/conquest')
    ap.add_argument('--three', help='directory holding package/ of three@' + THREE_VERSION)
    a = ap.parse_args()
    out = os.path.abspath(a.out)
    if os.path.basename(os.path.dirname(out)) != '_site' and not out.startswith(os.path.join(ROOT, '_site')):
        die('refusing to write outside _site/ (git-ignored): ' + out)

    reach, dangling = collect()
    files = {}
    for path, src in reach.items():
        files[package_path(path)] = src
    for name in SHELL_FILES:
        src = os.path.join(ROOT, 'site', name)
        if not os.path.exists(src):
            die('missing shell file site/' + name)
        files[name] = src
    for need in ('core/dist/core.js', 'builder/dist/builder.js'):
        if need not in files:
            die(need + ' is missing: build it first ((cd core && npm run build); (cd builder && node build.mjs))')
    vendor_three(files, a.three)
    files['THIRD_PARTY_LICENSES.txt'] = write_third_party(files)
    items = {}
    for path, src in files.items():
        raw = open(src, 'rb').read()
        if path.endswith(('.html', '.js', '.css', '.json', '.md', '.txt')):
            raw = transform(path, raw.decode('utf8')).encode('utf8')
        items[path] = raw
    if MINIFY:
        before = sum(len(v) for v in items.values())
        minify_js(items)
        print('make_site: minified JS, %.0f kB -> %.0f kB' % (before / 1024, sum(len(v) for v in items.values()) / 1024))
    problems = ['reachable file does not exist: ' + d for d in dangling]
    problems += leak_check(items, not a.no_hash)
    problems += check_static_fetches(items)
    problems += check_parse(items)
    problems += check_shell_links(items)
    problems += check_dynamic_design(items)
    problems += check_top_level_out(items)
    if a.no_hash:
        print('make_site: WARNING hash leak check skipped (--no-hash)')
    for p, d in items.items():   # every page: noindex, GA only with the one id, no Open Graph / canonical / sitemap, no other third-party host
        if p.endswith('.html'):
            s = d.decode('utf8', errors='ignore')
            if '<meta name="robots" content="noindex, nofollow">' not in s:
                problems.append('page without the noindex meta: ' + p)
            problems += page_meta_problems(p, s)
            if 'googletagmanager.com/gtag/js?id=' in s and GA_ID not in s:
                problems.append('unexpected GA id in ' + p)
    if 'sitemap.xml' in items or 'robots.txt' in items:
        problems.append('sitemap.xml / robots.txt must not be in the package')
    problems += ['still loads from a CDN: ' + p for p, d in items.items() if p.endswith('.html') and b'cdn.jsdelivr' in d]
    for p in items:   # every packaged file is reachable from an entry, a shell file or the vendored three.js, by construction; assert it
        if p not in files:
            problems.append('unreachable file in package: ' + p)
    if a.list:
        for p in sorted(items):
            print('%8d  %s' % (len(items[p]), p))
    if problems:
        print('LEAK CHECK / PACKAGE CHECK FAILED:', file=sys.stderr)
        for p in problems:
            print('  - ' + p, file=sys.stderr)
        sys.exit(1)

    if os.path.isdir(out):
        shutil.rmtree(out)
    manifest = []
    for path in sorted(items):
        dst = os.path.join(out, path)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        open(dst, 'wb').write(items[path])
        manifest.append({'path': path, 'size': len(items[path]), 'sha256': hashlib.sha256(items[path]).hexdigest()})
    commit = git('rev-parse', '--short', 'HEAD')
    dirty = bool(git('status', '--porcelain', '--', 'labs', 'fx', 'core', 'builder', 'site', 'tools/make_site.py'))
    release = open(os.path.join(ROOT, 'VERSION')).read().strip() if os.path.isfile(os.path.join(ROOT, 'VERSION')) else None   # 0.MINOR.PATCH, bumped by tools/release.py
    stamp = (release or time.strftime('%Y%m%d.%H%M', time.gmtime())) + '+' + (commit or 'nogit') + ('-dirty' if dirty else '')
    pm = re.search(r'export const PACK_VERSION\s*=\s*(\d+)\s*;', open(os.path.join(ROOT, 'builder', 'src', 'pack.ts'), encoding='utf8').read())
    pack = int(pm.group(1)) if pm else None   # None: the telemetry client then reports nothing
    open(os.path.join(out, 'version.json'), 'w').write(json.dumps({'version': stamp, 'release': release, 'commit': commit, 'dirty': dirty, 'built': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'files': len(manifest), 'pack': pack}, indent=1) + '\n')
    open(os.path.join(out, 'manifest.json'), 'w').write(json.dumps({'version': stamp, 'files': manifest}, indent=1) + '\n')
    total = sum(m['size'] for m in manifest)
    print('make_site: wrote %d files (%.1f kB + manifest, version.json) to %s, version %s' % (len(manifest), total / 1024, out, stamp))
    print('make_site: leak check passed.')
    if os.path.isdir(os.path.join(ROOT, '_out', 'data', 'decoded')):   # ROM-only NAMES (skills, warlords, kingdoms, ...) from the player's built tables: 0 hits allowed (tools/rom_text_leak_check.mjs)
        r = subprocess.run(['node', os.path.join(ROOT, 'tools', 'rom_text_leak_check.mjs'), '--dir', out], capture_output=True, text=True)
        print('make_site: ' + r.stdout.splitlines()[0] if r.stdout else 'make_site: name leak check produced no output')
        if r.returncode:
            die('ROM-only names found in the package:\n' + r.stdout)
    if a.dry_run and not a.publish:
        die('--dry-run only makes sense with --publish')
    if a.publish:
        if not a.site_repo:
            die('--publish needs a site repo: pass --site-repo DIR, set CONQUEST_SITE_REPO or create tools/site_local.json (tools/site_local.example.json)')
        publish(out, items, os.path.abspath(a.site_repo), a.dry_run)
    else:
        print('make_site: not published. Run with --publish [--dry-run] (docs/DEPLOY.md)')


def sh(cwd, *a):
    r = subprocess.run(['git', '-C', cwd, *a], capture_output=True, text=True)
    if r.returncode:
        die('git ' + ' '.join(a) + ' failed in ' + cwd + ': ' + r.stderr.strip())
    return r.stdout


def publish(out, items, repo, dry):
    """Copy the package into <repo>/conquest/. Replaces the folder (files no longer in the package are deleted) by a rename swap, so a failed
    copy never leaves a half-written conquest/. Leaves unrelated unstaged changes outside conquest/ alone (refuses only if some are staged). NEVER commits, stages or pushes."""
    if not os.path.isdir(os.path.join(repo, '.git')):
        die('not a git checkout: ' + repo + ' (use --site-repo)')
    other = [l for l in sh(repo, 'status', '--porcelain', '-uall').splitlines() if not l[3:].strip('"').startswith('conquest/')]
    staged = [l for l in other if l[0] not in ' ?']
    if staged:
        die('the site repo has STAGED changes outside conquest/ (unstage them, they would land in the publish commit):\n  ' + '\n  '.join(staged))
    if other:
        print('make_site: note: %d unrelated uncommitted file(s) in the site repo are left alone; commit only conquest/ (git add conquest):\n  %s' % (len(other), '\n  '.join(other)))
    target = os.path.join(repo, 'conquest')
    old = {}
    for dp, dn, fn in os.walk(target):
        for f in fn:
            fp = os.path.join(dp, f)
            old[os.path.relpath(fp, target).replace(os.sep, '/')] = sha(fp)
    new = {p: hashlib.sha256(d).hexdigest() for p, d in items.items()}
    new['manifest.json'] = sha(os.path.join(out, 'manifest.json'))
    new['version.json'] = sha(os.path.join(out, 'version.json'))
    added, removed = sorted(set(new) - set(old)), sorted(set(old) - set(new))
    changed = sorted(p for p in new if p in old and new[p] != old[p])
    print('\nPackage file list (%d files):' % len(new))
    for p in sorted(new):
        size = len(items[p]) if p in items else os.path.getsize(os.path.join(out, p))
        print('%9d  %s%s' % (size, p, '  [new]' if p in added else '  [changed]' if p in changed else ''))
    print('\n%s: %d added, %d changed, %d removed, %d unchanged -> %s' % ('DRY RUN' if dry else 'Publishing', len(added), len(changed), len(removed), len(new) - len(added) - len(changed), target))
    for p in removed:
        print('   removed  ' + p)
    if dry:
        print('make_site: dry run, nothing written.')
        return
    stage, trash = os.path.join(repo, '.conquest.new'), os.path.join(repo, '.conquest.old')
    for d in (stage, trash):
        if os.path.exists(d):
            shutil.rmtree(d)
    shutil.copytree(out, stage)
    if os.path.exists(target):
        os.rename(target, trash)
    os.rename(stage, target)
    if os.path.exists(trash):
        shutil.rmtree(trash)
    print('\nSite repo status (conquest/ only):')
    print(sh(repo, 'status', '--short', '--', 'conquest').rstrip() or '  (no changes)')
    print(sh(repo, 'diff', '--stat', '--', 'conquest').rstrip() or '  (no diff for already-tracked files)')
    print('\nmake_site: NOT committed, NOT pushed. Review, then:\n  cd %s && git add conquest && git commit -m "Update /conquest/" && git push' % repo)


if __name__ == '__main__':
    main()
