# Legal requirement: no ROM content, ever

**This is the project's single most important rule.** Every design decision follows from it.

## The rule
Nothing extracted or derived from the Pokémon Conquest ROM may be distributed by this project, whether in the repository, in releases, in CI artifacts or anywhere else. That covers graphics, models, textures, maps, text, music, sound, video, data tables and code.

This project distributes only:
1. **Original code**: the port engine, platform layer and tools.
2. **A builder tool** that reads a ROM the *player* supplies and generates all game data locally on their machine.

Players must provide their own legally dumped cartridge (`VPYT`, USA/Australia Rev 0 or 1). This is the same model as [emerald-3ds](https://github.com/ZallaxDev/emerald-3ds).

## What is allowed in the repo
- Code that *parses* ROM formats, and format documentation (offsets, field meanings, magic values, record sizes, algorithms such as decompression or the MSG.DAT XOR key).
- Short illustrative hex excerpts in docs (a header or a few bytes).
- Checksums or hashes of the expected ROM, used to validate player input.
- Original assets we create ourselves (UI, new HD art drawn from scratch, shaders).

## What is NOT allowed
- Extracted files, PNGs, models, text dumps, JSON tables or audio, even small ones.
- ROM-only NAMES (warrior skills, warlords, kingdoms, buildings, gimmicks, Conquest-specific items / abilities) in shipped files or committed data: use ids / indices and read the name from the player's ROM text at runtime. Public Gen V facts (species, move, item, ability names) are fine. `tools/rom_text_leak_check.mjs` enforces it on the package (publish gate) and reports on the repo; docs and code comments that name ROM things for reverse engineering are a known, reported set to scrub or rewrite before the public release.
- Hardcoded copies of ROM data in source code (stat tables, map grids, vertex data, dialogue). The data must be *read from the ROM at build time*.
- Pre-built data packs or patched ROMs.
- AI-upscaled or edited versions of ROM assets. These are still derivatives, so the upscaling has to happen inside the player's local build.

## Source-code license
- The source code written for this project is released under the **Unlicense** (public-domain dedication, verbatim text from unlicense.org): `LICENSE` at the repo root, published as `LICENSE.txt` in the site package and linked from the landing page and footer.
- **No copyright claim and no holder**: no personal name, handle or "authors" line appears anywhere. This was the owner's explicit request (decided 2026-11-09).
- It covers CODE only. The game, and all Nintendo / Game Freak / Creatures / TECMO KOEI / The Pokémon Company material, is not included and not licensed by this project.
- Landing page: sections How it works, Legal and privacy, AI use disclosure, Licenses (text in [LEGAL_PAGE_TEXT.md](LEGAL_PAGE_TEXT.md), approved by the owner). `THIRD_PARTY_LICENSES.txt` is generated into the package by `tools/make_site.py` (it fails if a vendored library is missing from the list); `check_shell_links` fails the build if a shell page links to a file that is not packaged.
- Third-party code keeps its own license (e.g. `vendor/three/LICENSE.txt`, MIT, three.js).
- `game/singleplayer/lines.json` (character text) is the owner's own writing, currently shipped with empty text; the page no longer mentions it (the Unlicense statement covers code only). Decide its licence if text is added.

## How we enforce it
- The ROM lives in `_rom/` and all extraction output goes to `_out/`. `.gitignore` excludes both folders and any `*.nds`. Reference screenshots and recordings of the original game go in `_ref/` (and any emulator core in `_emu/`), which are ignored and blocked the same way, as are emulator save states (`*.mln`, `*.ml0`..`*.ml9`). The leading underscore also keeps GitHub Pages from ever publishing them.
- A pre-commit hook (`tools/hooks/pre-commit`, installed with `git config core.hooksPath tools/hooks`) refuses commits containing ROM files, save states, anything under `_rom/`, `_out/`, `_ref/`, `_emu/` or `out/`, or files over 5 MB.
- Every extraction step is scripted. Nothing is hand-copied, so the builder can reproduce everything from the player's own ROM.
- The full ROM → output mapping is tracked in []. When you add a new extracted asset type, add its row there.
- Before every commit, check `git ls-files` for anything ROM-derived.

*This is a project policy, not legal advice.*
