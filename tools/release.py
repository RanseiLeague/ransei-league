#!/usr/bin/env python3
"""Cut a release: bump 0.MINOR.PATCH in VERSION, promote the CHANGELOG.md Unreleased section, commit those two files, create an annotated tag vX.Y.Z.

Usage: python3 tools/release.py minor|patch|--set 0.X.Y [--dry-run]

Needs: a clean git tree, a non-empty `## [Unreleased]` section in CHANGELOG.md (at least one bullet), a tag that does not exist yet.
Never pushes. tools/make_site.py reads VERSION into version.json ("release"), and tools/deploy.py production insists HEAD carries the matching tag..
"""
import argparse, datetime, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VER_RE = re.compile(r'^0\.(\d+)\.(\d+)$')
UNRELEASED_RE = re.compile(r'^## \[Unreleased\][ \t]*\n', re.M)


class ReleaseError(Exception):
    pass


def bump(current, part=None, explicit=None):
    m = VER_RE.match(current)
    if not m:
        raise ReleaseError('VERSION %r is not 0.MINOR.PATCH' % current)
    minor, patch = int(m.group(1)), int(m.group(2))
    if explicit is not None:
        if not VER_RE.match(explicit):
            raise ReleaseError('--set must look like 0.MINOR.PATCH, got %r' % explicit)
        new = explicit
    elif part == 'minor':
        new = '0.%d.0' % (minor + 1)
    elif part == 'patch':
        new = '0.%d.%d' % (minor, patch + 1)
    else:
        raise ReleaseError('say minor, patch or --set 0.X.Y')
    nm = VER_RE.match(new)
    if (int(nm.group(1)), int(nm.group(2))) <= (minor, patch):
        raise ReleaseError('new version %s is not above %s' % (new, current))
    return new


def promote_changelog(text, version, date):
    """Returns the CHANGELOG text with Unreleased emptied and its content under '## [version] - date'. Raises if Unreleased is missing or has no bullet."""
    m = UNRELEASED_RE.search(text)
    if not m:
        raise ReleaseError('CHANGELOG.md has no "## [Unreleased]" heading')
    rest = text[m.end():]
    nxt = re.search(r'^## ', rest, re.M)
    body = rest[:nxt.start()] if nxt else rest
    tail = rest[nxt.start():] if nxt else ''
    if not re.search(r'^\s*[-*] \S', body, re.M):
        raise ReleaseError('CHANGELOG.md: the Unreleased section is empty (add at least one "- ..." bullet) before releasing')
    return text[:m.end()] + '\n## [%s] - %s\n' % (version, date) + body.rstrip('\n') + '\n\n' + tail


def git(root, *a, check=True):
    r = subprocess.run(['git', '-C', root, *a], capture_output=True, text=True)
    if check and r.returncode:
        raise ReleaseError('git %s failed: %s' % (' '.join(a), r.stderr.strip()))
    return r.stdout.strip()


def release(root, part=None, explicit=None, dry_run=False, today=None, out=print):
    vpath, cpath = os.path.join(root, 'VERSION'), os.path.join(root, 'CHANGELOG.md')
    if not os.path.isfile(vpath) or not os.path.isfile(cpath):
        raise ReleaseError('VERSION and CHANGELOG.md must exist in ' + root)
    cur = open(vpath).read().strip()
    new = bump(cur, part, explicit)
    tag = 'v' + new
    if git(root, 'status', '--porcelain'):
        raise ReleaseError('the git tree is not clean; commit or stash first (a release commit touches only VERSION and CHANGELOG.md)')
    if git(root, 'tag', '--list', tag):
        raise ReleaseError('tag %s already exists' % tag)
    date = today or datetime.date.today().isoformat()
    newlog = promote_changelog(open(cpath, encoding='utf8').read(), new, date)
    out('release: %s -> %s (tag %s, %s)%s' % (cur, new, tag, date, '  [dry run, nothing written]' if dry_run else ''))
    if dry_run:
        return new
    open(vpath, 'w').write(new + '\n')
    open(cpath, 'w', encoding='utf8').write(newlog)
    git(root, 'add', 'VERSION', 'CHANGELOG.md')
    git(root, 'commit', '-m', 'Release ' + tag, '--', 'VERSION', 'CHANGELOG.md')
    git(root, 'tag', '-a', tag, '-m', 'Ransei League ' + new)
    out('release: committed and tagged %s locally. NOT pushed.\nNext: python3 tools/deploy.py staging --yes, test, then python3 tools/deploy.py production --yes' % tag)
    return new


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('part', nargs='?', choices=['minor', 'patch'])
    ap.add_argument('--set', dest='explicit', help='exact version 0.X.Y (must be higher than VERSION)')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--root', default=ROOT, help=argparse.SUPPRESS)
    a = ap.parse_args(argv)
    try:
        release(a.root, a.part, a.explicit, a.dry_run)
    except ReleaseError as e:
        print('release: ' + str(e), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
