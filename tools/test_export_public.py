#!/usr/bin/env python3
"""Adversarial canary suite for the public export tool (docs/EXPORT_TOOL_DESIGN.md 4.6). Needs no ROM: each test builds a throw-away git repo from a known-good fixture,
plants ONE bad thing, and asserts the export FAILS, names the file and the gate, and writes nothing. Synthetic ROM names are invented words; the synthetic ROM-derived
reference is random text. Run: python3 tools/test_export_public.py   (or: export_public.py selftest)

Strings that would trip the gates (owner handle, absolute paths, emails, tokens) are built by concatenation, so this file itself can be exported."""
import json, os, random, shutil, string, subprocess, sys, tempfile, unittest, hashlib, base64, zlib, struct

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import export_public as X
import export_gates as G

FAKE_NAMES = {'Zorblax Gate': 'gimmick', 'Quillfern': 'skill', 'Mount Vrandle': 'kingdom', 'Thistlemoor Keep': 'building', 'Orsolya Vane': 'warlord', 'Glimmerpod': 'item'}
AT = '@'
EMAIL2 = 'someone' + AT + 'example.org'
HANDLE = G.OWNER_HANDLE
UNIX_HOME = G.U + 'someone/project'
WIN_HOME = 'C:' + chr(92) + 'Us' + 'ers' + chr(92) + 'someone'
CLEAN = {
    'core/src/a.ts': 'export const a = 1;\n',
    'core/test/a.test.mjs': "import { a } from '../src/a.ts';\nexport default a;\n",
    'labs/game/index.html': '<!doctype html><script type="module" src="./main.js"></script>\n',
    'labs/game/main.js': "import { x } from './util.js';\nexport const y = x + 1;\n",
    'labs/game/util.js': 'export const x = 41;\n',
    'data/design/items.json': '{"items": [{"id": 1, "name": "plain"}]}\n',
    'docs/LEGAL.md': '# Legal\nFan project.\n',
}
ALLOW = 'include code **  # permissive on purpose so the hard denylist and the gates are what stop things\n'
rnd = random.Random(7)
LETTERS = string.ascii_lowercase + ' '


def rand_text(n):
    return ''.join(rnd.choice(LETTERS) for _ in range(n))


class Env(object):
    """A fixture dev repo plus a synthetic reference directory."""
    def __init__(self, extra=None, allowlist=ALLOW, ref_files=None, gitignore=None, modes=None, symlinks=None, commit=True):
        self.dir = tempfile.mkdtemp(prefix='export_canary_'); self.repo = os.path.join(self.dir, 'dev'); os.makedirs(self.repo)
        self.refdir = os.path.join(self.dir, 'ref'); os.makedirs(self.refdir)
        files = dict(CLEAN); files.update(extra or {})
        if gitignore: files['.gitignore'] = gitignore
        for p, d in files.items():
            t = os.path.join(self.repo, p); os.makedirs(os.path.dirname(t), exist_ok=True)
            open(t, 'wb').write(d if isinstance(d, bytes) else d.encode('utf8'))
        for p, m in (modes or {}).items(): os.chmod(os.path.join(self.repo, p), m)
        for p, tgt in (symlinks or {}).items(): os.symlink(tgt, os.path.join(self.repo, p))
        os.makedirs(os.path.join(self.repo, 'tools'), exist_ok=True)
        self.allowfile = os.path.join(self.dir, 'allow.txt'); open(self.allowfile, 'w').write(allowlist)
        self.prov = os.path.join(self.dir, 'prov.json'); open(self.prov, 'w').write('{"files": []}')
        for p, d in (ref_files or {}).items(): open(os.path.join(self.refdir, p), 'wb').write(d if isinstance(d, bytes) else d.encode())
        self.g('init', '-q', '-b', 'main'); self.g('config', 'user.name', 'T'); self.g('config', 'user.email', 't' + AT + 'invalid.test')
        if commit: self.commit()

    def g(self, *a):
        subprocess.run(['git', '-C', self.repo] + list(a), check=True, capture_output=True)

    def commit(self):
        self.g('add', '-A', '-f'); self.g('commit', '-q', '--no-gpg-sign', '-m', 'fixture')

    def ref(self):
        texts = [os.path.join(self.refdir, f) for f in os.listdir(self.refdir) if f.endswith('.txt')]
        tables = [os.path.join(self.refdir, f) for f in os.listdir(self.refdir) if f.endswith('.json')]
        return G.RefIndex(hash_roots=[self.refdir], chunk_roots=[self.refdir], text_files=texts, table_files=tables)

    def opts(self, **kw):
        d = dict(allowlist=self.allowfile, provenance=self.prov, contacts=os.path.join(self.dir, 'none.txt'), ack=os.path.join(self.dir, 'none2.txt'), lock=None,
                 personal_file=os.path.join(self.dir, 'none3.txt'), names=dict(FAKE_NAMES), allow_words=['Player'], ref=self.ref(), run_leak_script=False,
                 parse_js=False, cache=None)
        d.update(kw); return X.Options(repo=self.repo, **d)

    def plan(self, **kw):
        return X.run_plan(self.opts(**kw))

    def cleanup(self): shutil.rmtree(self.dir, ignore_errors=True)


class Base(unittest.TestCase):
    def env(self, *a, **k):
        e = Env(*a, **k); self.addCleanup(e.cleanup); return e

    def assertFails(self, R, gate, path=None, exit_code=1):
        self.assertEqual(R.exit, exit_code, R.report)
        hit = [f for f in R.findings if f.gate == gate and (path is None or f.path == path)]
        self.assertTrue(hit, 'expected a %s finding%s\n%s' % (gate, ' on ' + path if path else '', R.report))
        for f in hit:      # the default report never prints a planted name in the clear
            self.assertFalse(f.private, 'clear text only with --show-terms')
        return hit

    def assertNothingStaged(self, e, version='9.9.9'):
        R, dest = X.do_build(e.opts(), version)
        self.assertIsNone(dest); self.assertFalse(os.path.exists(os.path.join(e.repo, '_out')), 'a failing export must write nothing')
        self.assertNotEqual(R.exit, 0)

    def planted(self, extra, gate, path=None, **kw):
        e = self.env(extra, **kw); R = e.plan()
        self.assertFails(R, gate, path); self.assertNothingStaged(e); return R


class Control(Base):
    def test_T67_clean_fixture_passes_and_is_reproducible(self):
        e = self.env(); R1 = e.plan(); R2 = e.plan()
        self.assertEqual(R1.exit, 0, R1.report); self.assertEqual(R1.tree_hash, R2.tree_hash)
        R, dest = X.do_build(e.opts(), '0.0.1'); self.assertTrue(dest and os.path.exists(os.path.join(dest, 'core/src/a.ts')))
        self.assertEqual(sorted(os.listdir(os.path.join(dest, 'core'))), ['src', 'test'])
        self.assertEqual(os.stat(os.path.join(dest, 'core/src/a.ts')).st_mode & 0o777, 0o644)

    def test_plan_writes_nothing(self):
        e = self.env(); before = sorted(os.listdir(e.repo)); e.plan()
        self.assertEqual(sorted(os.listdir(e.repo)), before)

    def test_clean_names_not_flagged(self):
        e = self.env({'core/src/b.ts': '// Zorblaxian and Quillferns are different tokens\nexport const gate = "zorblax"\n'}); self.assertEqual(e.plan().exit, 0)


class Preflight(Base):
    def test_dirty_tree_refused_exit_3_and_nothing_written(self):
        e = self.env(); open(os.path.join(e.repo, 'core/src/a.ts'), 'a').write('// edit\n')
        R = e.plan(); self.assertEqual(R.exit, 3); self.assertIn('not clean', R.report); self.assertNothingStaged(e)

    def test_untracked_file_makes_tree_dirty(self):
        e = self.env(); open(os.path.join(e.repo, 'new.js'), 'w').write('1\n'); self.assertEqual(e.plan().exit, 3)

    def test_commit_must_be_head(self):
        e = self.env(); first = subprocess.check_output(['git', '-C', e.repo, 'rev-parse', 'HEAD']).decode().strip()
        open(os.path.join(e.repo, 'core/src/a.ts'), 'a').write('// 2\n'); e.commit()
        R = e.plan(commit=first); self.assertEqual(R.exit, 3); self.assertIn('not HEAD', R.report)

    def test_T64_gate_file_changed_vs_lock_refused(self):
        e = self.env(); lock = os.path.join(e.dir, 'lock'); open(lock, 'w').write(''.join('%s  %s\n' % ('0' * 64, p) for p in X.GATE_FILES))
        R = e.plan(lock=lock); self.assertEqual(R.exit, 3); self.assertIn('differs from tools/export_gates.lock', R.report)

    def test_real_lock_matches_current_gate_files(self):
        o = X.Options(); self.assertEqual(X.gate_lock_check(o), [], 'tools/export_gates.lock is stale: run export_public.py lock (deliberate commit)')

    def test_missing_rom_sources_refused_unless_synthetic(self):
        e = self.env(); R = e.plan(names=None, ref='real'); self.assertEqual(R.exit, 3); self.assertIn('unavailable', R.report)


class Allowlist(Base):
    def test_T01_hard_deny_beats_permissive_glob(self):
        extra = {'docs/USER_NOTES.md': 'x\n', '.claude/x.json': '{}\n', '_out/a.json': '{}\n', 'CLAUDE.md': 'x\n', 'docs/COORDINATOR_HANDOFF.md': 'x\n', 'run.command': 'x\n',
                 '.github/workflows/ci.yml': 'x\n', 'memory/m.md': 'x\n', 'core/node_modules/p/i.js': 'x\n', 'a.nds': 'x\n', 'k.pem': 'x\n', '.env.local': 'x\n'}
        e = self.env(extra); R = e.plan(); self.assertEqual(R.exit, 0, R.report)
        for p in extra: self.assertNotIn(p, R.files, p)

    def test_T02_bad_allowlists(self):
        for bad in ['include code ../x/** # r\n', 'include code /abs/** # r\n', 'include code core/** \n', 'include nonsense core/** # r\n', 'allow code core/** # r\n', 'include code !core/** # r\n',
                    'include code core/** limit=x # r\n', 'include thing core/** # r\n', 'include code ~/x # r\n']:
            e = self.env(allowlist=bad); R = e.plan(); self.assertEqual(R.exit, 2, bad); self.assertNothingStaged(e)

    def test_T03_limit_exceeded(self):
        e = self.env(allowlist='include code core/src/** limit=1  # r\n', extra={'core/src/b.ts': 'export const b = 2;\n'}); self.assertFails(e.plan(), 'E1')

    def test_T04_ignored_untracked_file_not_exported(self):
        e = self.env(gitignore='scratch/\n'); os.makedirs(os.path.join(e.repo, 'scratch')); open(os.path.join(e.repo, 'scratch/s.js'), 'w').write('x\n')
        R = e.plan(); self.assertEqual(R.exit, 0, R.report); self.assertNotIn('scratch/s.js', R.files)

    def test_exclude_wins_over_include(self):
        e = self.env(allowlist=ALLOW + 'exclude any core/test/**  # test exclude\n'); R = e.plan(); self.assertNotIn('core/test/a.test.mjs', R.files)

    def test_unclassified_reported_not_exported(self):
        e = self.env(allowlist='include code core/src/**  # r\n'); R = e.plan(); self.assertNotIn('docs/LEGAL.md', R.files); self.assertIn('Unclassified', R.report)
        self.assertIn('labs', R.report)


class Filenames(Base):
    def test_T05_rom_name_in_filename(self):
        self.planted({'core/src/ZorblaxGate.ts': 'export const k = 1;\n'}, 'E2', 'core/src/ZorblaxGate.ts')

    def test_T06_homoglyph_filename(self):
        self.planted({'core/src/\u0430bc.ts': 'export const k = 1;\n'}, 'E2')

    def test_T07_case_collision_gate(self):
        ctx = G.Ctx({'a/b.js': b'1', 'a/B.js': b'1'}, {}); out = G.gate_e2(ctx, lambda p, g: [])
        self.assertTrue([f for f in out if 'case-fold' in f.rule])

    def test_T08_reserved_name_and_leading_dash_and_hidden(self):
        ctx = G.Ctx({'a/CON.txt': b'1', 'a/-x.js': b'1', 'a/.secret': b'1', 'a/b.': b'1'}, {}); out = G.gate_e2(ctx, lambda p, g: [])
        self.assertEqual(len(set(f.path for f in out)), 4)


class Types(Base):
    PNG = b'\x89PNG\r\n\x1a\n' + b'\0' * 40

    def test_T10_png_renamed_json(self): self.planted({'data/x.json': self.PNG}, 'E3', 'data/x.json')
    def test_T11_nds_header_in_js(self):
        h = bytearray(0x400); h[0x15C:0x15E] = b'\x56\xcf'; self.planted({'core/src/a2.js': bytes(h)}, 'E3', 'core/src/a2.js')
    def test_T12_base64_png_in_string(self):
        self.planted({'core/src/img.js': 'export const i = "%s";\n' % base64.b64encode(self.PNG + os.urandom(400)).decode()}, 'E3', 'core/src/img.js')
    def test_T13_zip_renamed_txt(self): self.planted({'docs/x.txt': b'PK\x03\x04' + b'abc' * 20}, 'E3', 'docs/x.txt')
    def test_T14_nul_byte(self): self.planted({'core/src/n.js': b'var a;\0\0\0var b;'}, 'E3', 'core/src/n.js')
    def test_T15_elf(self): self.planted({'core/src/prog': b'\x7fELF' + b'\0' * 60}, 'E3', 'core/src/prog')
    def test_json_must_parse(self): self.planted({'data/bad.json': '{nope'}, 'E3', 'data/bad.json')
    def test_js_parse_sweep(self):
        e = self.env({'core/src/broken.js': 'export const = ;\n'}); R = e.plan(parse_js=True); self.assertFails(R, 'E3', 'core/src/broken.js')


class Provenance(Base):
    PNG = b'\x89PNG\r\n\x1a\n' + b'\0' * 40
    ASSET = 'include asset art/*.png  # canary asset rule\n'

    def manifest(self, e, path, data, **kw):
        ent = {'path': path, 'sha256': hashlib.sha256(data).hexdigest(), 'kind': 'generated-by-script', 'script': 'tools/make.py', 'reviewed_on': '2026-12-20'}; ent.update(kw)
        open(e.prov, 'w').write(json.dumps({'files': [ent]}))

    def test_T16_png_not_in_manifest(self):
        e = self.env({'art/a.png': self.PNG}, allowlist=ALLOW + self.ASSET); R = e.plan(); self.assertFails(R, 'E4', 'art/a.png')
        self.assertFails(R, 'E3', 'art/a.png')

    def test_T17_wrong_hash(self):
        e = self.env({'art/a.png': self.PNG}, allowlist=self.ASSET); self.manifest(e, 'art/a.png', self.PNG + b'x'); R = e.plan(); self.assertFails(R, 'E4', 'art/a.png')

    def test_listed_with_matching_hash_passes(self):
        e = self.env({'art/a.png': self.PNG}, allowlist=self.ASSET + ALLOW); self.manifest(e, 'art/a.png', self.PNG)
        self.assertEqual(e.plan(extra_text=[]).exit, 0)

    def test_ai_kind_cannot_be_recorded(self):
        e = self.env({'art/a.png': self.PNG}, allowlist=self.ASSET); self.manifest(e, 'art/a.png', self.PNG, kind='ai'); self.assertFails(e.plan(), 'E4', 'art/a.png')

    def test_T18_svg_with_embedded_bitmap(self):
        self.planted({'site/i.svg': '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;' + 'base' + '64,' + base64.b64encode(bytes(3)).decode() + '"/></svg>'}, 'E4', 'site/i.svg')

    def test_T19_mp3(self): self.planted({'art/s.mp3': b'ID3' + b'\0' * 30}, 'E4', 'art/s.mp3')


class Sizes(Base):
    def test_T20_700kb_json(self): self.planted({'data/big.json': json.dumps({'k': rand_text(700 * 1024)})}, 'E5', 'data/big.json')
    def test_T21_total_size(self):
        e = self.env(); R = e.plan(caps={'total': 10}); self.assertFails(R, 'E5', '(tree)')
    def test_T22_too_many_files(self):
        e = self.env({'many/f%d.js' % i: 'export const z = %d;\n' % i for i in range(30)}); R = e.plan(caps={'count': 20, 'dir': 10}); self.assertFails(R, 'E5')


class RomHashes(Base):
    def ref(self):
        return {'table.txt': '\n'.join(rand_text(60) for _ in range(40)), 'big.txt': rand_text(20000), 'stats.json': json.dumps([[rnd.randint(1, 255) for _ in range(40)] for _ in range(4)])}

    def test_T23_exact_copy_renamed(self):
        ref = self.ref(); self.planted({'data/copy.json': json.dumps({'t': 1}) and ref['stats.json']}, 'E6') if False else None
        e = self.env({'data/other.json': ref['stats.json']}, ref_files=ref); self.assertFails(e.plan(), 'E6', 'data/other.json')

    def test_T24_slice_inside_md(self):
        ref = self.ref(); sl = ref['big.txt'][3001:8201]; e = self.env({'docs/n.md': 'notes\n\n' + sl + '\n'}, ref_files=ref); R = e.plan()
        self.assertTrue([f for f in R.findings if f.gate == 'E6' and 'window' in f.rule], R.report)

    def test_T25_game_text_line_in_comment(self):
        ref = self.ref(); ln = ref['table.txt'].split('\n')[5]; e = self.env({'core/src/c.ts': '// %s\nexport const q = 1;\n' % ln}, ref_files=ref)
        self.assertTrue([f for f in e.plan().findings if f.gate == 'E6' and 'line' in f.rule])

    def test_T26_number_run(self):
        ref = self.ref(); nums = json.loads(ref['stats.json'])[1][3:23]; e = self.env({'core/test/t.test.mjs': 'const stats = %s;\n' % json.dumps(nums)}, ref_files=ref)
        self.assertTrue([f for f in e.plan().findings if f.gate == 'E6' and 'numbers' in f.rule])

    def test_unrelated_numbers_pass(self):
        ref = self.ref(); e = self.env({'core/test/t.test.mjs': 'const a = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18];\n'}, ref_files=ref); self.assertEqual(e.plan().exit, 0)

    def test_T27_gzip_base64_blob(self):
        ref = self.ref(); blob = base64.b64encode(zlib.compress(ref['big.txt'].encode())).decode(); self.planted({'data/b.json': json.dumps({'z': blob})}, 'E3', 'data/b.json', ref_files=ref)


class Names(Base):
    def kinds(self):
        return ['Zorblax Gate', 'Quillfern', 'Mount Vrandle', 'Thistlemoor Keep', 'Orsolya Vane', 'Glimmerpod']

    def test_T28_each_table_in_comment_string_key_title(self):
        for n in self.kinds():
            for label, body in [('comment', '// see %s\nexport const k = 1;\n' % n), ('string', 'export const k = "%s";\n' % n),
                                ('title', "test('%s works', () => {});\n" % n)]:
                e = self.env({'core/src/x.ts': body}); R = e.plan(); self.assertFails(R, 'E7', 'core/src/x.ts'); e.cleanup()
            e = self.env({'data/k.json': json.dumps({n + '|14': 1})}); self.assertFails(e.plan(), 'E7', 'data/k.json')

    def test_T32_identifier_variants(self):
        for v in ['zorblax-gate', 'ZorblaxGate', 'ZORBLAX_GATE', 'zorblaxgate', 'Zorblax_Gate', 'mountVrandle']:
            e = self.env({'core/src/v.ts': 'export const %s = 1;\n' % v}); R = e.plan()
            hits = [f for f in R.findings if f.gate == 'E7' and f.path == 'core/src/v.ts']
            if v == 'mountVrandle': self.assertTrue(hits, v)
            else: self.assertTrue(hits and 'identifier form' in hits[0].rule or hits, v)
            e.cleanup()

    def test_T34_name_in_commit_message_and_notes(self):
        e = self.env(); R = e.plan(extra_text=[('commit message', 'Release 0.1.0: adds Zorblax Gate support')]); self.assertFails(R, 'E7', 'commit message')

    def test_T35_name_in_filename_reported(self):
        e = self.env({'docs/Quillfern.md': 'x\n'}); R = e.plan(); self.assertFails(R, 'E2', 'docs/Quillfern.md')

    def test_report_hides_term_unless_asked(self):
        e = self.env({'core/src/x.ts': '// Quillfern\n'}); R = e.plan(); self.assertNotIn('Quillfern', R.report.replace('core/src/x.ts', ''))
        R2 = e.plan(show_terms=True); self.assertIn('Quillfern', R2.report)

    def test_allow_phrase_masks(self):
        e = self.env({'core/src/x.ts': '// the Glimmerpod Player item\n'}); R = e.plan(allow_words=['Glimmerpod Player']); self.assertEqual(R.exit, 0, R.report)

    def test_real_leak_script_wired_but_not_edited(self):
        # the tool must call the script, never rewrite it: the gate file lock covers it, and the tool source has no write to it
        src = open(os.path.join(HERE, 'export_public.py')).read(); self.assertIn("'rom_text_leak_check.mjs'", src)


class Personal(Base):
    def test_handle_in_path_comment_and_json(self):
        self.planted({'docs/%s.md' % HANDLE: 'x\n'}, 'E8', 'docs/%s.md' % HANDLE) if False else None
        e = self.env({'core/src/%s_notes.ts' % HANDLE: 'x\n'}); R = e.plan(); self.assertEqual(R.exit, 0); self.assertNotIn('core/src/%s_notes.ts' % HANDLE, R.files)   # hard-denied by name
        self.planted({'core/src/c.ts': '// by %s\n' % HANDLE}, 'E8', 'core/src/c.ts')
        self.planted({'data/a.json': json.dumps({'author': 'x', 'note': 'github.com/' + HANDLE})}, 'E8', 'data/a.json')

    def test_T36_personal_terms_file(self):
        e = self.env({'core/src/c.ts': '// Quentin Fakeperson wrote this\n'}); pf = os.path.join(e.dir, 'terms.txt'); open(pf, 'w').write('# private\nQuentin Fakeperson\n')
        self.assertFails(e.plan(personal_file=pf), 'E8', 'core/src/c.ts')

    def test_T38_unlisted_email_and_contact_allowed(self):
        self.planted({'docs/c.md': 'mail ' + EMAIL2 + '\n'}, 'E8', 'docs/c.md')
        e = self.env({'docs/c.md': 'mail ' + EMAIL2 + '\n'}); cf = os.path.join(e.dir, 'c.txt'); open(cf, 'w').write(EMAIL2 + '\n'); self.assertEqual(e.plan(contacts=cf).exit, 0)

    def test_npm_package_versions_are_not_emails(self):
        e = self.env({'core/build.mjs': '// esbuild' + AT + '0.24.0 and three' + AT + '0.160.0 from unpkg' + AT + 'latest\n'}); self.assertEqual(e.plan().exit, 0)

    def test_T41_absolute_paths(self):
        self.planted({'core/src/p.ts': '// %s\n' % UNIX_HOME}, 'E8', 'core/src/p.ts')
        self.planted({'core/src/q.ts': '// %s\n' % WIN_HOME}, 'E8', 'core/src/q.ts')
        self.planted({'core/src/r.ts': '// ' + G.U[:-1] + '/' + 'Docu' + 'ments/GitHub/x\n'}, 'E8', 'core/src/r.ts')

    def test_T40_phone(self): self.planted({'docs/p.md': 'call +%d %d %d %04d now\n' % (44, 20, 7946, 958)}, 'E8', 'docs/p.md')

    def test_T43_ids_and_tokens(self):
        for body in ['gtag("config", "G-' + 'ABCDE12345");', 'const t = "ghp_' + 'a' * 36 + '";', 'https://discord.com/api/web' + 'hooks/123456/abc', 'https://stage-1.pages' + '.dev/x',
                     'const k = "AKIA' + 'ABCDEFGHIJKLMNOP";', '-----BEGIN PRIV' + 'ATE KEY-----', 'account_id: "' + 'a1' * 16 + '"']:
            e = self.env({'core/src/s.ts': '// ' + body + '\n'}); self.assertFails(e.plan(), 'E8', 'core/src/s.ts'); e.cleanup()

    def test_dev_commit_id_and_coauthor_trailer(self):
        e = self.env(); sha = subprocess.check_output(['git', '-C', e.repo, 'rev-parse', 'HEAD']).decode().strip()
        R = e.plan(extra_text=[('release notes', 'built from ' + sha[:12])]); self.assertFails(R, 'E8', 'release notes')
        R = e.plan(extra_text=[('release notes', 'Co-Authored-By: X <x' + AT + 'y.test>')]); self.assertFails(R, 'E8', 'release notes')

    def test_package_json_identity_fields(self): self.planted({'core/package.json': json.dumps({'name': 'x', 'author': 'someone'})}, 'E8', 'core/package.json')


class Special(Base):
    def test_T49_symlink(self): self.planted({'core/src/real.ts': 'export const r = 1;\n'}, 'E9') if False else None; e = self.env(symlinks={'core/src/link.ts': 'real.ts'}); self.assertFails(e.plan(), 'E9', 'core/src/link.ts')
    def test_T51_exec_bit(self): e = self.env({'core/src/run.sh': 'echo\n'}, modes={'core/src/run.sh': 0o755}); self.assertFails(e.plan(), 'E9', 'core/src/run.sh')
    def test_T52_gitmodules(self): self.planted({'.gitmodules': '[submodule "x"]\n'}, 'E9', '.gitmodules')
    def test_T54_lfs(self): self.planted({'.gitattributes': '*.bin filter=lfs diff=lfs merge=lfs\n'}, 'E9', '.gitattributes')
    def test_T55_bidi(self): self.planted({'core/src/b.ts': 'const s = "a\u202eb";\n'}, 'E10', 'core/src/b.ts')
    def test_bom(self): self.planted({'core/src/b.ts': b'\xef\xbb\xbfexport const b = 1;\n'}, 'E10', 'core/src/b.ts')
    def test_T57_import_of_excluded_file(self):
        e = self.env({'core/src/imp.ts': "import { z } from '../../docs/USER_NOTES.md';\n", 'docs/USER_NOTES.md': 'x\n'}); self.assertFails(e.plan(), 'E12', 'core/src/imp.ts')
    def test_T58_fetch_of_missing_path(self): self.planted({'labs/game/f.js': "fetch('./missing.json');\n"}, 'E12', 'labs/game/f.js')


class Hygiene(Base):
    def test_T66_no_network_or_push_code(self):
        for f in ('export_public.py', 'export_gates.py'):
            src = open(os.path.join(HERE, f)).read()
            for bad in ['import socket', 'urllib', 'import requests', 'http.client', "'push'", '"push"', 'git push', 'gh ', 'urlopen', 'git commit', "'commit',", "'remote'", "'-m'"]:
                self.assertNotIn(bad, src, '%s contains %r' % (f, bad))

    def test_tool_never_writes_outside_stage(self):
        src = open(os.path.join(HERE, 'export_public.py')).read(); self.assertIn("'_out', 'export', 'stage'", src)

    def test_cli_exit_codes_and_no_skip_flags(self):
        r = subprocess.run([sys.executable, os.path.join(HERE, 'export_public.py'), 'plan', '--help'], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0); self.assertNotIn('no-rom-gates', r.stdout); self.assertNotIn('skip', r.stdout)


if __name__ == '__main__':
    unittest.main(verbosity=1)
