// Battle UI for the Skirmish lab: unit card, attack list + preview, rosters, banner, confirm + end-of-battle summary.
// Reads the Game (state, selection, stats) and the core; all rules maths comes from the core (see preview.js).
import { previewOption, effLabel } from './preview.js';
import { armyOf, sideLabel, sideCss } from './army.js';
import { verdictOf } from './runmode.js';
import { bigArt, preloadBigArt } from '../shared/bigart.js';
import { loadTypeIcons, typeIcon } from '../shared/typeicons.js';
import { STATUS_NAMES, statusDetail } from './status.js';
import { tipText } from './tip.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DIR_NAMES = ['North', 'East', 'South', 'West'];
const TYPE_COLORS = { Normal: '#a8a77a', Fire: '#ee8130', Water: '#6390f0', Electric: '#f7d02c', Grass: '#7ac74c', Ice: '#96d9d6', Fighting: '#c22e28',
  Poison: '#a33ea1', Ground: '#e2bf65', Flying: '#a98ff3', Psychic: '#f95587', Bug: '#a6b91a', Rock: '#b6a136', Ghost: '#735797', Dragon: '#6f35fc',
  Dark: '#8b6e5e', Steel: '#b7b7ce', Blaze: '#ee8130', Tide: '#6390f0', Grove: '#7ac74c', Gale: '#a98ff3' };
const hpColor = f => f > 0.5 ? '#4ade80' : f > 0.25 ? '#facc15' : '#ef4444';
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

export class BattleUI {
  constructor({ core, pack, pokemon, root, stage, book = null }) {
    Object.assign(this, { core, pack, pokemon, root, stage, book });
    loadTypeIcons(root).then(ok => { if (ok && this.g) this.refresh(); });   // the game's own type badges (tools/hud.py), chips until they load
    this.g = null; this.abilityNames = null; this.labels = []; this.labelRaf = 0; this.focusRaf = 0;
    this.logKey = matchMedia('(max-width: 1100px)').matches ? 'skirmish.logOpen.narrow' : 'skirmish.logOpen';   // the narrow layout floats the log over the board: closed by default
    this.logOpen = lsGet(this.logKey, this.logKey.endsWith('narrow') ? '0' : '1') === '1';
    $('logh').onclick = () => this.toggleLog();
    $('b-logtoggle').onclick = () => this.toggleLog();
    this.applyLog();
  }
  async init() {
    try { const r = await fetch('../../_out/data/decoded/Tokusei.json'); if (r.ok) this.abilityNames = (await r.json()).map(a => a.name); } catch {}
  }
  toggleLog() { this.logOpen = !this.logOpen; lsSet(this.logKey, this.logOpen ? '1' : '0'); this.applyLog(); }
  applyLog() { $('logwrap').classList.toggle('collapsed', !this.logOpen); $('logcaret').innerHTML = this.logOpen ? '&#9662;' : '&#9656;'; $('b-logtoggle').textContent = this.logOpen ? 'Hide log' : 'Log'; }

  attach(game) {
    this.g = game; $('end').hidden = true; this.refresh();
    preloadBigArt(this.root, game.setup.units.map(u => this.pokemon[u.species])).then(() => { if (this.g === game) this.refresh(); });   // frame the big art
  }
  detach() { this.g = null; this.clearLabels(); this.lower?.closeConfirm(false); }

  // ---------- helpers ----------
  /** Unit preview: the species' big art (stl_pokemon_l, labs/shared/bigart.js) in a w x h tile, never resampled. */
  art(sp, w, h) { return bigArt(this.root, this.pokemon[sp], w, h, 'portrait'); }
  /** The unit's real Atk / Def / Spd as the damage formula sees them (core unitStats: its Link, grade, bonus, stage, status, ability). */
  stats(u) { return this.core.unitStats(this.g.S.data, u); }
  /** One of the game's own effectiveness texts (HUD atlas `lo` cells 317-319) as a DOM image; '' for neutral or without the HUD art. */
  effImage(eff, k = 1) {
    const h = this.stage.hud, name = eff === 0 ? 'noeffect' : eff > 100 ? 'super' : eff < 100 ? 'notvery' : null;
    if (!name) return h?.ready ? '' : null;          // the original shows no text for a neutral hit
    const cell = name && h?.ready && h.doc.groups.lo.text?.[name], r = cell != null && cell !== false && h.atlas.lo.cells[cell];
    if (!r) return null;
    const a = h.atlas.lo.img;
    return `<i class="effimg" title="${name}" style="display:inline-block;width:${r[2] * k}px;height:${r[3] * k}px;background:url(${a.src}) -${r[0] * k}px -${r[1] * k}px/${a.naturalWidth * k}px auto;image-rendering:pixelated"></i>`;
  }
  typeChips(ids) {
    const names = this.pack.typeNames || [];
    return ids.map(i => { const n = names[i] ?? 'Type ' + i; const ic = typeIcon(this.root, i, 1, n); if (ic) return ic; return `<span class="chip" style="background:${TYPE_COLORS[n] || '#9aa3b5'}">${esc(n)}</span>`; }).join('');
  }
  typeName(i) { return (this.pack.typeNames || [])[i] ?? 'Type ' + i; }
  who(side) {
    const g = this.g;
    return g.mode === 'hotseat' ? 'Player ' + (g.S.rules.turnOrder.indexOf(side) + 1) : g.mode === 'aivai' ? 'AI' : g.isHuman(side) ? 'You' : 'AI';
  }
  abilityName(id) { return id < 0 ? null : (this.abilityNames?.[id] ?? 'Ability ' + id); }
  // ---------- everything ----------
  refresh() {
    if (!this.g) return;
    this.docks?.invalidate(); this.renderBanner(); this.renderRoster(); this.renderInfo(); this.renderOpts(); this.renderPreview(); this.renderButtons();
  }

  renderBanner() {
    const g = this.g, S = g.S, rules = S.rules;
  }

  renderButtons() {
    this.lower?.invalidate();                          // the DS button row (lowerdock.js) replaces Wait / End turn / Warrior Skill / Undo
  }
  /** Warrior Skill availability of a unit, from the core (canUseSkill; reasons mirror its tests). show = the unit has a skill at all. */
  skillState(u) {
    const c = this.core, S = this.g.S, id = c.skillsOn(S) ? c.warlordSkill(S, u) : -1;
    if (id < 0) return { show: false, ok: false };
    const sk = c.skillDef(S, id), d = (S.rules.levels && this.g.pack.skillText?.get(id)) || this.book?.skill(u.warlord)?.desc || '';   // levels: the reworked text (data/design/warrior_skills.json) where the rework changed the effect
    let reason = '';
    if (u.skillUsed) reason = 'already used this battle';
    else if (u.blockKind === c.ITEM_NOISEMAKER && (u.blockTimer ?? 0) !== 0) reason = `blocked by ${this.g.pack?.itemNames?.[c.ITEM_NOISEMAKER] || 'an item effect'}`;
    else if (!c.canUseSkill(S, u)) reason = 'nobody would change';
    else if (u.side !== S.side || !this.g.canAct(u)) reason = 'not this unit\'s turn';
    return { show: true, ok: !reason, name: sk.name, desc: d, reason };
  }
  /** Item command state of a unit: the held item (itemOf), usable per core canUseItem (+ modelled effects). */
  itemState(u) {
    const c = this.core, S = this.g.S, id = c.itemOf(S, u);
    if (id < 0 || id === c.NO_ITEM || !S.data.items?.[id]?.valid) return { show: false, ok: false };
    const ok = c.canUseItem(S, u) && u.side === S.side && this.g.canAct(u), reason = ok ? '' : u.side !== S.side || !this.g.canAct(u) ? 'not this unit\'s turn' : u.blockKind === c.ITEM_NOISEMAKER && (u.blockTimer ?? 0) !== 0 ? `blocked by ${this.g.pack?.itemNames?.[c.ITEM_NOISEMAKER] || 'an item effect'}` : 'it would have no effect now';
    return { show: true, ok, reason, id, desc: tipText('item', id), name: this.g.pack?.itemNames?.[id] || `Item ${id}` };
  }
  /** Warrior Skills running on a unit: "Name 2" = turns left (counter per source, ticked at the unit's army phase start). */
  skillBadges(u) {
    const S = this.g.S;
    return (u.skillCounters || []).filter(c => c.turns > 0).map(c => ({ name: this.core.skillDef(S, c.skill)?.name ?? 'Skill ' + c.skill, turns: c.turns }));
  }

  // ---------- unit card -> upper docks (UI-2: the unit plate is drawn by docks.js; Info / status details move to UI-8) ----------
  subject() {
    const g = this.g; if (!g) return null;
    const id = g.levels && g.sel != null ? g.sel : (g.hoverId ?? g.sel ?? g.insp);   // LEVELS: while a unit is commanded the panel stays on it (hovering a target must not swap in the enemy's moves: the selected slot keeps its highlight and the V2 buttons stay usable)
    return id == null ? null : g.S.units.find(u => u.id === id) || null;
  }
  renderInfo() { this.docks?.invalidate(); }

  // ---------- attacks + preview ----------
  selUnit() { const g = this.g; return g.sel != null ? g.S.units.find(x => x.id === g.sel) : null; }
  renderOpts() {
    const g = this.g, box = $('opts'), u = this.selUnit();
    if (!box) return;                                   // the side-panel attack list is gone (brief 8); the board's target bubbles are the UI
    if (!u) { box.innerHTML = '<span class="dim">Select a unit to see its attacks.</span>'; return; }
    if (!g.opts.length) { box.innerHTML = '<span class="dim">No target in range' + (u.hasMoved ? '. Wait or end turn.' : '. Move closer.') + '</span>'; return; }
    const S = g.S;
    box.innerHTML = '';
    for (const o of g.opts) {
      const b = document.createElement('button'); b.className = 'opt' + (g.hotOpt === o ? ' hot' : '');
      const preds = previewOption(this.core, S, u, o);
      const mvT = S.data.moves[S.data.species[u.species].move].type;
      b.innerHTML = `<b>${typeIcon(this.root, mvT, 1, this.typeName(mvT))} ${preds.length ? 'Attack ' + preds.map(p => esc(g.names.get(p.t.id).name)).join(' + ') + (o.objects?.length ? ' + ' + o.objects.length + ' object' + (o.objects.length > 1 ? 's' : '') : '') : o.objects?.length ? 'Hit ' + o.objects.map(i => esc(S.data.gimmicks?.types[S.objects[i].type]?.name ?? 'object')).join(' + ') : 'Use move'}</b>${this.stage.opts.dmgSpread ? `<br><small>${preds.map(p =>
        `${esc(g.names.get(p.t.id).name)} ${p.min === p.max ? p.min : p.min + '–' + p.max}${p.koSure ? ' KO' : p.koPossible ? ' (KO?)' : ''}`).join(', ')}</small>` : ''}`;
      b.onmouseenter = () => g.setHot(o); b.onmouseleave = () => g.setHot(null);
      b.onclick = () => g.act(g.attackAction(u.id, o, null));
      box.appendChild(b);
    }
  }
  /** Preview for the hovered option; also puts a small label over each target on the battlefield. */
  renderPreview() {
    const g = this.g, u = this.selUnit(), o = g.hotOpt;
    this.clearLabels();
    if (!u || !o || g.busy) { $('prevbox').hidden = true; return; }
    const preds = previewOption(this.core, g.S, u, o);
    $('prevbox').hidden = true;                          // the damage spread panel is removed ( decision 4); the target bubble is the preview
    // on-board labels only for the Modern HUD: the DS HUD shows the game's own target bubble instead (side panel keeps the detail)
    if (!this.g.stage.hud?.ds) for (const p of preds) {
      const el = document.createElement('div'); el.className = 'tlabel';
      el.innerHTML = `${p.mid} <small>${Math.round(p.hit)}%</small>${p.decoy ? `<small class="decoy"> ${p.decoy.absorbs ? 'decoy absorbs ' + (p.decoy.breaks ? 'and breaks' : '-' + p.decoy.mid) : 'decoy blocks'}</small>` : ''}`;   // like the original's bubble: one damage number over the hit chance
      $('labels').appendChild(el); this.labels.push({ el, x: p.t.x, y: p.t.y });
    }
    this.placeLabels();
  }
  placeLabels() {
    cancelAnimationFrame(this.labelRaf);
    if (!this.labels.length || !this.g) return;
    for (const l of this.labels) {
      const s = this.stage.screenOf(l.x, l.y);
      l.el.style.left = s.x + 'px'; l.el.style.top = (s.y - 26) + 'px';
    }
    this.labelRaf = requestAnimationFrame(() => this.placeLabels());          // follows the camera
  }
  clearLabels() { cancelAnimationFrame(this.labelRaf); this.labels = []; $('labels').innerHTML = ''; }

  // ---------- roster ----------
  renderRoster() {
    const g = this.g, S = g.S, alive = new Map(S.units.map(u => [u.id, u]));
    const myTurn = g.isHuman(S.side) && !S.over && !g.busy;
    $('roster').innerHTML = g.sides.map(side => {
      const all = g.setup.units.filter(u => u.side === side), live = all.filter(u => alive.has(u.id)).length;
      const active = !S.over && S.side === side;
      const tiles = all.map(su => {
        const u = alive.get(su.id), sp = S.data.species[su.species];
        const cant = u && active && !u.hasActed && !this.core.canCommand(S, u);       // asleep / frozen / paralysed: greyed, cannot be selected
        const cls = !u ? 'ko' : u.hasActed ? 'acted' : cant ? 'cant' : (active ? 'ready' : '');
        const mark = !u ? '&#10005;' : u.hasActed ? '&#10003;' : cant ? '&#10074;' : active ? '&#9679;' : '';
        const f = u ? u.hp / u.maxHp : 0;
        const can = u && myTurn && side === S.side && g.canAct(u);
        return `<button class="rtile ${cls}${g.sel === su.id ? ' sel' : ''}" data-id="${su.id}" ${u ? '' : 'disabled'} title="${esc(g.names.get(su.id)?.name ?? sp.name)}${this.book && su.warlord >= 0 ? ` (${esc(this.book.label(su.warlord))})` : ''}${u ? ` — HP ${u.hp}/${u.maxHp}${u.hasActed ? ', acted' : cant ? ', cannot act this phase' : can ? ', click to select' : ''}` : ' — knocked out'}">
          ${this.art(su.species, 64, 56)}${this.book && su.warlord >= 0 ? `<span class="wbadge" title="${esc(this.book.label(su.warlord))}">${this.book.badge(su.warlord, 20)}</span>` : ''}<span class="mark">${mark}</span>${u && u.status ? `<span class="rst" title="${STATUS_NAMES[u.status]}">${(STATUS_NAMES[u.status] || '?').slice(0, 3).toUpperCase()}</span>` : ''}${u && this.skillBadges(u).length ? `<span class="rsk" title="${esc(this.skillBadges(u).map(k => k.name + ' ' + k.turns + 't').join(', '))}">&#9733;${Math.max(...this.skillBadges(u).map(k => k.turns))}</span>` : ''}<span class="mini"><i style="width:${100 * f}%;background:${hpColor(f)}"></i></span></button>`;
      }).join('');
      return `<div class="rside"><div class="rhead${active ? ' active' : ''}" style="color:${sideCss(side)}"><span>${active ? '&#9654; ' : ''}${sideLabel(side)} <span class="dim">(${this.who(side)})</span></span><span>${live}/${all.length}</span></div><div class="rtiles">${tiles}</div></div>`;
    }).join('');
    $('roster').querySelectorAll('.rtile').forEach(b => {
      const id = +b.dataset.id;
      b.onclick = () => g.rosterClick(id);
      b.onmouseenter = () => g.setHover(id); b.onmouseleave = () => g.setHover(null);
    });
  }

  /** Centre the camera on a unit (keeps zoom and angle: the camera and its target move together). */
  focusUnit(id) {
    const st = this.stage, v = st.views.get(id), u = this.g.S.units.find(x => x.id === id);
    if (!u || !st.model || !v) return;
    const to = st.model.center(u.x, u.y, 0), delta = to.clone().sub(st.controls.target);
    cancelAnimationFrame(this.focusRaf);
    const t0 = performance.now(), last = { k: 0 };
    const step = now => {
      const k = Math.min(1, (now - t0) / 260), e = 1 - Math.pow(1 - k, 3), dk = e - last.k; last.k = e;
      const d = delta.clone().multiplyScalar(dk);
      st.camera.position.add(d); st.controls.target.add(d); st.controls.update();
      if (k < 1) this.focusRaf = requestAnimationFrame(step);
    };
    this.focusRaf = requestAnimationFrame(step);
  }

  // ---------- end-turn confirmation: the end-turn confirmation with Yes / No, drawn by the lower dock (lowerdock.js) ----------
  confirmEnd(units, onYes) { this.lower.askEndTurn(onYes); }
  get confirmOpen() { return !!this.lower?.confirmOpen; }

  // ---------- end-of-battle summary ----------
  /** Lab bar under the result screen (UI-6; the summary card is gone): Rematch / New battle / Copy replay / Result screen, plus the lab-only stats table when the option is on. */
  showBar(sum, { onRematch, onNew, onCopy, onResult }) {
    const w = sum.winner, g = this.g, stats = (() => { try { return localStorage.getItem('skirmish.opt-sumstats') === '1'; } catch { return false; } })();
    const title = w < 0 ? (sum.timeout ? "Time's up (lab option: draw)" : 'Draw') : g.mode === 'ai' ? (verdictOf(g, w) === 'victory' ? 'Victory' : 'Defeat') : sideLabel(w) + "'s team wins";
    const rows = stats ? sum.units.map(u => `<tr class="${u.alive ? '' : 'dead'}${sum.mvp === u.id ? ' mvp' : ''}"><td>${this.art(u.species, 48, 40)}<span class="s${armyOf(u.side)}">${esc(u.name)}</span>${sum.mvp === u.id ? '<span class="mvptag">MVP</span>' : ''}</td>
      <td>${u.dmg}</td><td>${u.kos}</td><td>${u.taken}</td><td>${u.alive ? `${u.hp}/${u.maxHp}` : 'KO'}</td></tr>`).join('') : '';
    $('endcard').innerHTML = `<div class="endbtns"><span class="dim">${title} - turns taken ${sum.turns}</span><button id="e-rematch" class="primary">Rematch (same seed)</button><button id="e-new">New battle</button><button id="e-copy">Copy replay</button><button id="e-result">Result screen</button><button id="e-close" title="Look at the battlefield">Close</button></div>
      ${stats ? `<table class="units"><thead><tr><th>Unit (lab stats, not in the original)</th><th>Dealt</th><th>KOs</th><th>Taken</th><th>HP left</th></tr></thead><tbody>${rows}</tbody></table>` : ''}
      <p id="e-msg" class="dim" style="font-size:11px;text-align:center;margin:6px 0 0"></p>`;
    $('e-rematch').onclick = onRematch; $('e-new').onclick = onNew; $('e-copy').onclick = onCopy; $('e-result').onclick = onResult;
    $('e-close').onclick = () => { $('end').hidden = true; };
    $('end').hidden = false;
  }
}
