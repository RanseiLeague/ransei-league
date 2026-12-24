# Ransei League

An unofficial, non-commercial fan-made tactics game in the style of a Nintendo DS strategy game, with a new single-player roguelite mode: build a squad, climb the map through trainers, wild Pokémon, shops and rests, beat eight Gym leaders, then face the Elite Four and the Champion.

**Public test 0.1.** Work in progress; testers wanted.

> Not affiliated with, endorsed by or sponsored by Nintendo, Game Freak, Creatures, TECMO KOEI (Koei Tecmo), The Pokémon Company or any related company. Pokémon, Pokémon Conquest and all related names, characters and trademarks belong to their respective owners.

## What this is, and what it is not

- It is a browser game that runs on your own device. This repository holds **original code, tools and documentation only**.
- It contains **no ROM and nothing taken from the game**: no graphics, text, models, music or data. None is hosted on the site or distributed in this repository, and none ever will be.
- You must supply **your own legally dumped ROM** of *Pokémon Conquest*, USA / Australia release (game code `VPYT`), **Rev 0 or Rev 1**, from a cartridge you own. This project does not tell you where to get one, and asks you not to send ROM files or extracted game assets to anyone through it.

  Accepted ROMs (the page checks what is inside the file, not its name):

  ```
  Pokémon Conquest (NTR-VPYT) (Rev. 0).nds
  ```

  ```
  Pokemon Conquest (USA, Australia) (Rev 1) (NDSi Enhanced).nds
  ```

- When you give the page your ROM, a builder script on the page reads it and generates the game data **inside your browser**. The ROM is never uploaded. The built data stays in your browser's storage, and you can delete it at any time from the setup page.
- It is non-commercial.

## Try it

Open **https://ranseileague.com** and choose "Set up and play". The first build takes a few minutes and needs free browser storage. When a new version changes how the data is built, you need to run the build from your ROM again.

## Test-release status and known limits

- Early test build: expect bugs, missing polish and changes between versions.
- The game saves in your browser only, so clearing site data deletes your runs.
- Rules differ from the original in places (the new run mode adds levels and other systems of its own).
- There is no known-issues list yet. Please report what you find (see "Reporting a bug" below).

## Supported browsers

- Best tested: current **Chrome or Edge on a desktop**.
- **Firefox is not supported yet.** Safari: not tested.
- Phones: tested only on one iPhone in Chrome, in landscape. Other phones and browsers: not tested.
- The build from a real ROM has not been tested in every browser. Only the browsers named above as best tested have been tried.

## Anonymous run reports (optional, off by default)

The site has no advertising, no third-party analytics, no tracking and sets no cookies. It has one optional feature: **anonymous run reports, which are OFF unless you choose Yes** (the first-launch question preselects No; you can change it any time in Settings).

If you turn it on, the game sends one small report when a run ends, and one more at your next visit if you left a run unfinished. A report holds only numbers and fixed words: the site version, the difficulty, the rules mode, how the run ended, how many warriors you had, and for each battle its kind and number, win or loss, turns, army size, which Pokémon your units were (each as a number only), their levels and their type numbers, and the moves your units used: each move as a number only, with how many times it was used, how many of those uses hit and the total damage it did in that battle. At the end of the run it also lists the move numbers each of your units knows. It holds no names of Pokémon, moves, items or warriors (a Pokémon or a move is only a number), no text you typed, no save, no seed, no device details and no ID that belongs to you. Settings has a "View what will be sent" window that shows the exact report. If you turned reports on before they included Pokémon numbers, the game asks you again, and sends none unless you say Yes.

The reports go to this site's own server and are stored without your IP address; the host still sees ordinary web-server request data, such as an IP address, in its own logs (this project has not checked how long the host keeps those logs). Reports are kept while they are useful for balancing the game, and are archived or deleted when storage fills up; there is no fixed retention date. Because reports are anonymous, nobody can find which ones are yours, so they cannot be deleted one person at a time: to stop them, choose Off. "Delete my local data" removes your choice and any unsent report from this browser, but it cannot delete reports that were already sent.

The full privacy text is on the site (Legal and privacy) and in [docs/LEGAL_PAGE_TEXT.md](docs/LEGAL_PAGE_TEXT.md). This is a project policy statement, not legal advice.

## Licences

- **Project source code:** the Unlicense, a public-domain dedication with no warranty. See [LICENSE](LICENSE). It covers the code only.
- **three.js** (MIT) is served with its licence; see `THIRD_PARTY_LICENSES.txt` on the site and [docs/third_party/](docs/third_party/).
- **PokeAPI-derived numbers:** Generation V stats, move facts and learnsets, and gender ratios are factual numbers derived from the PokeAPI data CSVs ([github.com/PokeAPI/pokeapi](https://github.com/PokeAPI/pokeapi), BSD 3-Clause, copyright 2013-2023 Paul Hallett and PokéAPI contributors). No PokeAPI art, sound or text is used. This project is not endorsed by PokéAPI. See [docs/DATA_PROVENANCE.md](docs/DATA_PROVENANCE.md).
- **The game itself** (graphics, text, music, data and everything Nintendo, Game Freak, Creatures, TECMO KOEI and The Pokémon Company own) is not part of this project and is not licensed by it.

## AI use

- **No AI-generated art or sound.** No AI image generation and no AI upscaling is used on any art, sprite, icon, background, font, sound, music or voice. The logo is hand-drawn by the project owner (original characters).
- The game's art and sound come from the ROM you supply and are processed on your own device, in your browser. They are not redistributed. The processing steps are simple and documented: crop, whole-number scaling, mirroring, palette swaps, and placing pieces together with simple shapes, plus the display filters.
- Some interface shapes and effects (rings, arrows, medal rims, badges, check marks, small icons and effects) are drawn by code. That code was written with AI assistance, under the owner's direction. It is the same as drawing lines and simple shapes. It is not generated artwork. [docs/ART_PROVENANCE.md](docs/ART_PROVENANCE.md) ("No AI-generated art: how every asset is made, step by step") documents every asset step by step.
- The project's code, tools, tests, documentation and design and balance data were written with AI assistance: Claude, made by Anthropic, used through Claude Code, under the direction of the project owner. The owner makes the design decisions. The character lines are written by the owner.

## Reporting a bug

Use the issue forms (Bug, Feedback, Balance) of the public repository, `RanseiLeague/ransei-league` on GitHub. The game also has a "Report a bug" button that opens the bug form. If you do not use GitHub, email **contact@ranseileague.com**. Please include the site version (the build stamp in the footer) and your browser. Do **not** attach screenshots of game art, ROM files or extracted game assets. This is a test release; replies may take about a week.

Pull requests are not accepted for 0.1; issues and discussion are welcome.

## Rights holders and takedown requests

If you own rights in something you believe this project should not contain or link to, write to **contact@ranseileague.com** and say what and where. The aim is to respond quickly.

## For developers

Documentation is in [docs/](docs/) (start with [docs/LEGAL.md](docs/LEGAL.md) for the no-ROM-content rule; [docs/DATA_PROVENANCE.md](docs/DATA_PROVENANCE.md) and [docs/ART_PROVENANCE.md](docs/ART_PROVENANCE.md) say where the data and art come from). The longer build and format notes are not published in this version.
