// Battle controller: owns the BattleState and the action log. Every state change goes through core.step().
import { previewOption } from './preview.js';
import { slotStates, statMessage, fxMoveIndex, STAT_NAME, lockMessage, lockEndMessage, scatterMessage, swapMessage, lockReason } from './levelsbattle.js';
import { stageArrows } from './stagefx.js';
import { tipWaza } from './tip.js';   // LEVELS (slice E2): only used while this.levels
import { BattleStrip } from './battlestrip.js';
import { armyOf, sideLabel, setArmyNames } from './army.js';
import { objectItems, objectItem } from './objects.js';
import { GimmickFx } from './gimmickfx.js';
import { playRollEnd } from './rollfall.js';
import { STATUS_NAMES, STATUS_VERB, statusEffectId, CURE_EFFECT, SKIP_TEXT, BLOCK_TEXT, CURE_TEXT, CHANNEL_NAME } from './status.js';

const $ = id => document.getElementById(id);
/** Design weather zones: HUD chip name and the messages (our own English wording, [G] not extracted from the game). */
const SCREEN_NAME = { physical: 'Reflect', special: 'Light Screen', both: 'Veil', status: 'Safeguard' };   // design screens (core/src/guard.ts)
const ZONE_TEXT = {
  sun: { name: 'Sun', start: 'The sunlight turned harsh!', end: 'The harsh sunlight faded.', chip: '' },
  rain: { name: 'Rain', start: 'It started to rain!', end: 'The rain stopped.', chip: '' },
  sand: { name: 'Sand', start: 'A sandstorm kicked up!', end: 'The sandstorm subsided.', chip: 'is buffeted by the sandstorm' },
  hail: { name: 'Hail', start: 'It started to hail!', end: 'The hail stopped.', chip: 'is pelted by hail' },
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
import { CELL_MSG } from './cellfx.js';
import { KIND as CELL_KIND } from '../cells/catalog.js';
const CELL_NAME = new Proxy({}, { get: (_, k) => CELL_KIND[k]?.name.toLowerCase() });
import { Speed } from './speed.js';
import { flashFx } from '../shared/settingsdef.js';   // Battle cut-ins setting (design choice, not ROM)
import { AutoBattle } from './autobattle.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DIR_NAMES = ['North', 'East', 'South', 'West'];
const sideSpan = s => `<span class="s${armyOf(s)}">${sideLabel(s)}'s team</span>`;
const key = c => c.x + ',' + c.y;

export class Game {
  /**
   * cfg: { core, pack, stage, pokemon, mapEntry, grid, setup, sides, seed, mode, onEnd }
   * mode: 'ai' | 'aivai' | 'hotseat'
   */
  constructor(cfg) {
    this.skipMove = new Set();   // units that declined their post-priority move this phase (cleared at End turn)
    Object.assign(this, cfg);
    this.S = null; this.actions = []; this.busy = 0; this.sel = null;
    this.dead = false; this.reach = []; this.opts = []; this.hotOpt = null;
    this.hoverId = null; this.summaryReady = false; this.endReason = null; this.gfx = new GimmickFx(this);
    this.stats = new Map(cfg.setup.units.map(u => [u.id, { dmg: 0, kos: 0, taken: 0 }]));   // per unit: damage dealt / KOs scored / damage taken
    this.checks = [];                  // preview-vs-actual samples (debug: window.__lab.game.checks)
    this.pendingPred = null; this.acting = null; this.scene = null;
    this.human = new Set(cfg.mode === 'ai' ? [cfg.sides[0]] : cfg.mode === 'hotseat' ? cfg.sides : []);
    this.names = new Map();            // unit id -> {name, side}
    this.auto = new AutoBattle(this);
    this.aiRng = cfg.core.streamOf(cfg.core.sfc32, cfg.core.sfc32.init((cfg.seed ^ 0x5a5a5a5a) >>> 0));
  }
  get c() { return this.core; }
  isHuman(side) { return this.human.has(side) && !this.auto?.takesOver(side); }      // Auto battle (autobattle.js): the AI plays the player's side

  async start() {
    const { core, stage } = this;
    this.S = core.newBattle(this.setup, this.seed);
    if (this.levels) { const m = this.trackerCfg?.uidOf; this.tracker = new core.ResultTracker(this.S, this.sides[0], m ? id => m[id] ?? id : undefined); }   // LEVELS: fielded / kills for the run's XP award (core multimove.ts)
    this.maxHp = new Map(this.S.units.map(u => [u.id, u.maxHp]));      // max HP per unit id (hpStat), kept for KO'd units
    setArmyNames(this.S, core, this.book, this.sideInfo);
    this.setup.units.forEach(u => this.names.set(u.id, { name: u.nickname || this.pokemon[u.species].name, side: u.side }));
    await stage.loadMap(this.mapEntry, this.grid);
    if (this.S.objects) {
      const n = await stage.setObjects(objectItems(core, this.S));
      stage.syncMapGroups(this.S.objects, true);
      if (!n && this.S.objects.length) console.info('[skirmish] gimmick objects are live in the rules but their props could not be drawn (run tools/gimmicks.py props)');
    }
    this.syncLifts();
    this.onLoad?.('units');   // single-player loading line (shared/loadmsg.js): the board is built, the units follow
    for (const u of this.S.units) {
      await stage.addUnit(u, this.pokemon[u.species], this.names.get(u.id).name, u.maxHp);
      stage.setHover(u.id, this.c.flies(this.S, u));   // Flying type / Levitate stay above liquid (fx/liquidsink.js)
    }
    this.ui.attach(this);
    stage.onClick = c => this.onClick(c);
    stage.onHover = (c, e) => this.onHover(c, e);
    $('log').innerHTML = '';
    this.log(`Battle start: map ${esc(this.mapEntry.id)}, seed ${this.seed}`, 'turn');
    this.log(`${sideSpan(this.S.side)} moves first.`);
    this.log(`<span class="dim">Time limit: ${this.S.rules.turnLimit} turns${this.S.rules.timeout === 'draw' ? ' (time-up is a draw: lab option)' : ' (time-up: the second army wins, as in the game)'}.</span>`);
    Speed.set(1);   // every battle starts at x1 (Auto starts off: new AutoBattle per Game)
    this.bindUi(); this.syncAll(); this.stage.cellfx?.sync(this.S); this.hud();
    this.onLoad?.('done');   // the loading line goes before the VS intro
    if (this.intro) await this.intro(this);                  // battle start scene (UI-6)
    this.auto.begin();
    if (!this.dead) this.afterAction();
  }
  /** Battle speed: the one multiplier (speed.js); assigning it (test harness) sets it for this session. */
  get speed() { return Speed.mult; }
  set speed(v) { Speed.set(v, false); }
  destroy() { Speed.set(1);
    this.dead = true; removeEventListener('keydown', this.keyHandler); this.offSpeed?.(); BattleStrip.remove('speed'); BattleStrip.remove('auto');
    this.stage.onClick = this.stage.onHover = null;
    this.stage.clearMarks(); this.stage.setPathPreview(null); this.stage.followId = null; this.stage.setSelected(null); this.tip(null); this.ui.detach();
  }

  // ---------- UI wiring ----------
  bindUi() {
    const sel = $('speed'), sync = v => { this.stage.timeScale = v; if (sel && sel.value !== String(v)) sel.value = String(v); };
    sel.onchange = e => Speed.set(+e.target.value);
    BattleStrip.add({ id: 'speed', order: 1, label: () => 'x' + Speed.mult, on: () => Speed.mult > 1, title: 'Battle speed (F / + / -)', click: () => Speed.cycle(1) });   // control strip under the minimap (battlestrip.js)
    this.offSpeed = Speed.on(v => { sync(v); BattleStrip.invalidate(); }); sync(Speed.mult);
    this.auto.bindUi();
    this.keyHandler = e => {
      if (this.dead || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.ui.confirmOpen) return;                       // the End Turn dialog (lowerdock.js) takes every key
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); this.requestEndTurn(); }
      else if (k === 'n') this.selectNext();
      else if (k === 'enter' && this.hotOpt && this.sel != null && !this.busy) this.act(this.attackAction(this.sel, this.hotOpt, this.stage.hoverCell));
      else if (k === 'tab' && this.opts.length) { e.preventDefault(); this.setHot(this.opts[(this.opts.indexOf(this.hotOpt) + 1) % this.opts.length]); }
      else if (k === 'f' || k === '+' || k === '=') Speed.cycle(1);       // battle speed (speed.js)
      else if (k === '-') Speed.cycle(-1);
      else if (k === 'l') this.ui.toggleLog();
      else if (k === 'u') this.auto.toggle();                // Auto battle on / off (autobattle.js)
    };
    addEventListener('keydown', this.keyHandler);
  }
  /** Undo move (the DS's B after moving): restore the battle state from just before the human's last move and drop that move
   *  from the action log, so state, hash and replay are exactly as if it never happened. Only until the unit acts. */
  canUndo() { return !!this.undo && !this.busy && !this.dead && !this.S.over && this.isHuman(this.S.side); }
  undoMove() {
    if (!this.canUndo()) return;
    const { state, actions, unit, facing } = this.undo; this.undo = null;
    this.S = state; this.actions.length = actions;
    this.syncAll();
    if (facing != null) this.stage.face(unit, facing);
    this.log(`<span class="dim">Move undone.</span>`);
    this.hud(); this.select(unit);
  }
  /** Warrior Skill command: does not use up the action, so the unit stays selected and the move cursor / attack menu comes back. */
  skillSelected() { const u = this.sel != null && !this.busy ? this.S.units.find(x => x.id === this.sel) : null; if (u && this.ui.skillState(u).ok) this.act({ type: 'skill', unit: u.id }); }
  /** Item command: the unit's own held item (core action 'item'); like the skill it does not use up the action. */
  itemSelected() { const u = this.sel != null && !this.busy ? this.S.units.find(x => x.id === this.sel) : null; if (u && this.ui.itemState(u).ok) this.act({ type: 'item', unit: u.id }); }
  waitSelected() { if (this.sel != null && !this.busy) this.act({ type: 'wait', unit: this.sel }); }
  /** Select the next unit of the side to play that has not acted (cycles by id) and centre the camera on it. */
  selectNext() {
    const S = this.S;
    if (this.busy || S.over || !this.isHuman(S.side)) return;
    const ready = S.units.filter(u => u.side === S.side && this.canAct(u)).sort((a, b) => a.id - b.id);
    if (!ready.length) return;
    const i = ready.findIndex(u => u.id === this.sel);
    const u = ready[(i + 1) % ready.length];
    this.select(u.id); this.ui.focusUnit(u.id);
  }
  /** Can be given orders now: not acted and not asleep / frozen / paralysed this phase (core canCommand). */
  canAct(u) { return (!u.hasActed && this.c.canCommand(this.S, u)) || this.pendingMove(u); }
  /** DESIGN priority (core reposition.ts): after a `priority { after_move }` attack the unit may still move up to `afterMove` cells (only if it had not moved this phase). It stays commandable: the move range shows,
   *  a click moves, Wait declines (a client-side skip: the core keeps the right until the phase ends). */
  pendingMove(u) { return u.hasActed && !!u.afterMove && !u.hasMoved && !this.skipMove.has(u.id) && this.c.canCommand(this.S, u) && this.c.canMove(this.S, u); }
  /** Roster portrait: centre on the unit, and select it if it is yours to command right now. */
  rosterClick(id) {
    const u = this.S.units.find(x => x.id === id); if (!u) return;
    this.ui.focusUnit(id);
    if (!this.busy && !this.S.over && this.isHuman(this.S.side) && u.side === this.S.side && this.canAct(u)) this.select(id);
  }
  setHover(id) { if (this.hoverId === id) return; this.hoverId = id; if (!this.dead) { this.ui.renderInfo(); } }
  log(html, cls = '') {
    const l = $('log'), div = document.createElement('div'); div.className = cls; div.innerHTML = html;
    l.appendChild(div); l.scrollTop = l.scrollHeight;
  }
  uname(id) { const n = this.names.get(id); return n ? `<span class="s${armyOf(n.side)}">${esc(n.name)}</span>` : '?'; }

  /** Tell the battle weather layer which weather the core has in force (state only; weatherfx.js fades it in / out). */
  syncWeather() { const z = this.S.zone; this.stage.weather?.set(z && z.turns > 0 ? z.kind : null); }
  /** LAB OVERRIDE (not a game rule, debug tab): put the core's own weather zone on the current state (kind sun | rain | sand | hail, null = none) so every zone rule (damage, chip, charge moves, accuracy) applies from here on. Sets BattleState.zone as a weather move does (fxstate.ts startZone) but with no user; it is hashed, so a replay of the action log alone will not reproduce it. */
  setLabWeather(kind) {
    const S = this.S; if (!S) return;
    if (!kind) delete S.zone; else S.zone = { kind, turns: 99, by: -1, move: 0 };
    this.hud();
  }
  hud() {
    this.syncWeather();
    const S = this.S, turn = `${this.c.turnsLeft(S)} left`;
    $('st-map').textContent = this.mapEntry.id; $('st-seed').textContent = this.seed;
    $('st-turn').textContent = `${turn}, side ${S.side}`;
    const zc = $('st-zone'); if (zc) { zc.textContent = S.zone ? `${ZONE_TEXT[S.zone.kind].name} ${S.zone.turns}` : '-'; zc.title = S.zone ? `${ZONE_TEXT[S.zone.kind].name}: ${S.zone.turns} round${S.zone.turns === 1 ? '' : 's'} left` : 'No weather'; }   // design weather zone chip (9.33)
    const cl = $('st-cells'); if (cl) { const n = this.stage.cellfx?.count ?? 0; cl.textContent = n ? String(n) : '-'; cl.title = n ? `${n} cell layer${n === 1 ? '' : 's'} on the board` : 'No cell layers'; }   // design cell effects (cellfx.js)
    const sc = $('st-screens'); if (sc) { const L = (S.screens || []).map((x) => `${SCREEN_NAME[x.kind]} ${x.turns} (side ${x.side})`); sc.textContent = L.length ? L.join(', ') : '-'; sc.title = L.length ? 'Active screens (rounds left)' : 'No screens'; }   // design guard family: active screens chip (guard.ts)
    $('st-hash').textContent = this.c.hashState(S).slice(0, 8);
    $('st-acts').textContent = this.actions.length;
    this.ui.refresh();
  }

  // ---------- state changes ----------
  /** Apply an action via core.step, then play its events. */
  async act(a) {
    if (this.dead) return;
    if (a.type === 'wait') { const wu = this.S.units.find(x => x.id === a.unit); if (wu && this.pendingMove(wu)) { this.skipMove.add(wu.id); this.log(`<span class="dim">${esc(this.names.get(wu.id)?.name ?? '?')} stays put.</span>`); this.select(null); return void this.afterAction(); } }   // DESIGN priority: Wait on the extra move step
    if (a.type === 'endTurn') this.skipMove.clear();
    const v = this.c.validate(this.S, a);
    if (!v.ok) { $('st-msg').textContent = 'Illegal: ' + v.reason; return; }
    const prev = this.S;
    this.pendingPred = null;
    if (a.type === 'attack') {            // what the preview said, for the preview-vs-actual check
      const au = prev.units.find(x => x.id === a.unit), sl = this.levels && au ? slotStates(this.c, this.pack, prev, au)[a.moveSlot ?? 0] : null, o = (sl ? sl.attacks : this.c.attackTargets(prev, a.unit)).find(x => x.dir === a.dir);
      if (au && o) this.pendingPred = new Map(previewOption(this.c, prev, au, o, sl?.id).map(p => [p.t.id, p]));
    }
    const { state, events } = this.c.step(prev, a);
    this.tracker?.feed(state, events);
    // a human move can be taken back until that unit acts; any other action ends the chance
    this.undo = a.type === 'move' && this.isHuman(prev.side)
      ? { state: prev, actions: this.actions.length, unit: a.unit, facing: this.stage.views.get(a.unit)?.facing } : null;
    this.S = state; this.actions.push(a);
    this.busy++; this.tip(null); this.hud();
    const acts = a.type === 'move' || a.type === 'attack';
    this.acting = acts ? a.unit : null; this.stage.setPathPreview(null);
    if (a.type === 'move') this.stage.follow(a.unit);               // the camera eases to the acting unit while the action plays (not on Wait / End turn)
    try { await this.play(prev, events); } finally { this.busy--; this.acting = null; this.scene = null; if (a.type === 'move' || this.stage.followId != null) this.stage.unfollow(); this.stage.attackCamEnd(); }
    if (this.dead) return;
    this.syncAll(); this.stage.cellfx?.sync(this.S); this.hud();
    this.afterAction();
  }
  /** Direction the attacker turns to: toward the chosen target (or, for the AI, the first one damaged); the core's direction when
   *  there is none or the target lies straight along it. */
  attackFacing(prev, e, events) {
    const a = this.actions[this.actions.length - 1], u = prev.units.find(x => x.id === e.unit); if (!u) return e.dir;
    const tid = events.find(x => x.type === 'damaged')?.target, tu = tid != null ? prev.units.find(x => x.id === tid) : null;
    const t = (a?.type === 'attack' && a.unit === e.unit && a.target) || tu; if (!t) return e.dir;
    const sx = t.x - u.x, sy = t.y - u.y; if (!sx && !sy) return e.dir;
    const along = [[0, -1], [1, 0], [0, 1], [-1, 0]][e.dir];
    if (sx * along[0] + sy * along[1] > 0 && (along[0] ? Math.abs(sx) >= Math.abs(sy) : Math.abs(sy) >= Math.abs(sx))) return e.dir;
    return Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 1 : 3) : (sy > 0 ? 2 : 0);
  }
  syncAll() {
    for (const u of this.S.units) { this.stage.syncUnit(u, u.hasActed && u.side === this.S.side && !this.pendingMove(u)); this.stage.setHp(u.id, u.hp); this.stage.setDecoy(u.id, u.sub || 0); this.stage.setRooted(u.id, (u.roots || []).length); this.stage.setStance(u.id, !!u.pursuit); this.stage.setHover(u.id, this.c.flies(this.S, u)); }
  }

  /** Name of the ability `id` for the log. */
  ab(id) { return esc(this.ui.abilityName(id) ?? 'ability'); }
  /** Ability of unit `id` (final state; abilities do not change during a battle). */
  abOf(id) { const u = this.S.units.find(x => x.id === id) || this.lastSeen?.get(id); return u ? this.c.abilityOf(this.S.data, u) : -1; }
  objName(type) { return esc(this.S.data.gimmicks?.types[type]?.name ?? 'Object'); }
  /** Display strings of a message event's variables: {02}F the unit's Pokemon, {02}P its warlord, {02}x the Gimmick.dat name, {02}d the item, {02}Z the army, {02}2 the number. */
  msgVars(e) {
    const u = e.unit === undefined ? null : this.setup.units.find(v => v.id === e.unit);
    return { unit: u ? (this.names.get(u.id)?.name ?? this.pokemon[u.species].name) : undefined, warlord: u && u.warlord >= 0 ? this.book?.get(u.warlord)?.name : undefined,
      objType: e.objType === undefined ? undefined : this.S.data.gimmicks?.types[e.objType]?.name, item: e.item === undefined ? undefined : this.pack?.itemNames?.[e.item],
      army: e.army === undefined ? undefined : sideLabel(e.army), number: e.number ?? e.gold };
  }

  /** The cells of object `i` that still hold it, with the lift (1/100 height units) it adds while its lift flag is `lift` (core liftHeight; Cell.l). */
  liftCells(i, lift) {
    const S = this.S, o = S.objects?.[i]; if (!o) return null;
    const h100 = this.c.liftHeight(S.data, { ...o, lift: lift ?? o.lift });
    const cells = (o.foot || []).filter(idx => S.map.cells[idx].i === i).map(idx => ({ x: idx % S.map.w, y: Math.floor(idx / S.map.w) }));
    return cells.length ? { cells, h100 } : null;
  }
  /** Seed the stage's per-cell lift from the battle state's baked cell lifts (Cell.l, 1/100 height units). */
  syncLifts() {
    const S = this.S; if (!S.objects) return;
    S.map.cells.forEach((c, idx) => { if (c.l) this.stage.setCellLift([{ x: idx % S.map.w, y: Math.floor(idx / S.map.w) }], c.l, false); });
  }

  async play(prev, events) {
    const st = this.stage, name = id => this.uname(id), S = this.S;
    const hpOf = new Map(prev.units.map(u => [u.id, u.hp]));
    this.lastSeen = new Map(prev.units.map(u => [u.id, u]));
    const maxOf = id => this.maxHp.get(id) ?? 1;
    const hpTo = async (id, hp) => { hpOf.set(id, hp); await st.countHp(id, hp); };      // the HP number counts to the new value
    const BLOCKERS = ['absorb', 'immune', 'perception', 'dodge'];
    let attacker = null;
    this.gfx.reset();
    this._cellMsg = new Set();   // board-layer messages already said in this action (one per kind and reason)
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'attacked') { const au = prev.units.find(x => x.id === e.unit); this._cellOrigin = au ? { x: au.x, y: au.y } : null; }
      if (window.sfx && !window.sfx.speciesRecord) window.sfx.speciesRecord = (sp) => (this.pokemon[sp]?.index ?? 0) - 1;   // unit species -> Pokemon.dat record (PAC index - 1) for the Pokemon voices
      window.sfx?.battle(e, this.S, e.type === 'battleEnd' && this.human.has(e.winner));   // sound (labs/shared/sound/boot.js)
      if (this.dead) return;
      // an endPhase arrival (unitPanGate, bit 1 of ctx + 0xBEE4): the step-on / area handlers start with a 4-tick pan to the unit, which runs
      // only under that bit. [L] drawn once, before the first event of the arrival (later handlers of the same arrival pan to the same cell)
      if (this.gfx.gate && e.type !== 'unitPanGate' && e.type !== 'message') {
        const c = this.gfx.unitCell(this.gfx.gate.unit); this.gfx.gate = null; if (c) await this.gfx.pan(c, 4);
      }
      switch (e.type) {
        case 'unitPanGate': this.gfx.gate = e.on ? { unit: e.unit } : null; break;
        case 'moved': {
          const n = events[i + 1], conf = n && n.type === 'confusionHop' && n.unit === e.unit;
          this.log(conf ? `${name(e.unit)} is confused and hops to (${e.to.x}, ${e.to.y}).` : `${name(e.unit)} moves to (${e.to.x}, ${e.to.y}).`);
          if (this.actions[this.actions.length - 1]?.type !== 'move') st.follow(e.unit);    // phase-start moves (confusion): the camera follows
          await st.hop(e.unit, this.findPath(prev, e.unit, e.from, e.to, e.ice)); break;
        }
        case 'confusionHop': {
          const moved = events[i - 1]?.type === 'moved' && events[i - 1].unit === e.unit;
          if (!moved) this.log(`${name(e.unit)} is confused and stumbles in place.`);
          if (e.dir === undefined) this.log(`&nbsp;&nbsp;<span class="dim">It finds no target; its action ends.</span>`);
          break;
        }
        case 'skillUsed': {
          const sk = this.c.skillDef(S, e.skill);   // the reworked table under levels (name / effects)
          if (e.skill === 22 && S.units.find(u => u.id === e.unit)?.side === this.sides[0]) this.greed = true;   // skill 22: BattleResult.greed (runmode.resultOf)
          this.log(`${name(e.unit)} uses <b>${esc(sk?.name ?? 'Warrior Skill')}</b>!${e.targets.length ? ` <span class="dim">(${e.targets.filter(t => t !== e.unit).map(t => name(t)).join(', ') || 'self'})</span>` : ''}`);
          const wu = this.S.units.find(u => u.id === e.unit), q = st.cutin.data?.cut.skill_quotes?.[wu?.warlord] ?? (await st.cutin.load() && st.cutin.data.cut.skill_quotes?.[wu?.warlord]);
          // Original: every skill use plays the warlord-only cut-in (mode 3) with the warlord's own shout; the skill name is not shown there, so the board float stays as the fallback / name display [adaptation]
          if (q && !st.cutin.suppress && flashFx() === 'full') { const rec = this.pokemon[wu.species].index - 1; await st.cutin.play({ species: rec, warlord: this.book?.artId ? this.book.artId(wu.warlord) : wu.warlord, type: st.cutin.data.cut.move_type[rec] ?? 0, quote: q.text }); }   // + option 'Show Pokemon in skill cut-in': the unit's normal cut-in Pokemon strip (adaptation)
          st.floatText(e.unit, sk?.name ?? 'Warrior Skill', ['#865d14', '#e7df8e'], true, 0, true);   // game font; colours = the banner's key-word pair [G]
          // ROM: maps each effect slot id to a battle effect spawned at every target's cell; the table below is its jump table (+ the unit animation ids, not drawn here [open]).
          const SKILL_FX = { 4: 0xB3, 8: 0xAC, 16: 0xB4, 22: 0xB4 };   // every other id without a unit-only animation (0..3, 5..7, 9..15, 18, 20, 27 use unit animations only) spawns 0xB5
          const UNIT_ANIM_ONLY = new Set([0, 1, 2, 3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 18, 20, 27]);
          const plays = [];
          for (const ef of sk?.effects ?? []) {
            if (UNIT_ANIM_ONLY.has(ef.id)) continue;
            const fxId = SKILL_FX[ef.id] ?? 0xB5;
            for (const t of e.targets.length ? e.targets : [e.unit]) plays.push(st.fx.puff(t, fxId));
          }
          await Promise.race([Promise.all(plays), sleep(1500 / this.speed)]); await sleep(150 / this.speed); break;
        }
        case 'skillEffect': {
          if (e.kind === 'cancelled') this.log(`&nbsp;&nbsp;${name(e.unit)}'s skill effects are cancelled.`);
          else if (e.kind === 'expired') this.log(`&nbsp;&nbsp;${name(e.unit)}'s skill effect ends.`);
          else if (e.kind === 'actAgain') { this.log(`&nbsp;&nbsp;${name(e.unit)} can act again!`); await sleep(250 / this.speed); }
          else if (e.amount != null) {
            const to = Math.min(maxOf(e.unit), (hpOf.get(e.unit) ?? 0) + e.amount);
            this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.effect === 22 ? 'is reduced to ' + e.amount + ' HP' : 'recovers ' + e.amount + ' HP'}.`);
            const hpNow = e.effect === 22 ? e.amount : to; await hpTo(e.unit, hpNow); await sleep(150 / this.speed);
          }
          break;
        }
        case 'waited': this.log(`${name(e.unit)} waits.`); break;
        case 'attacked': {
          attacker = e.unit;
          this.log(`${name(e.unit)} uses ${esc(this.S.data.moves[e.move].name)} (${DIR_NAMES[e.dir]}).`);
          const cur = this.S.units.find(u => u.id === e.unit);
          const run = events.find(x => x.type === 'dashed' && x.unit === e.unit && x.phase === 'after') ?? events.find(x => x.type === 'teleported' && x.unit === e.unit);   // hit-and-run: the unit is still on its attack cell here (S is the final state)
          if (cur) st.syncUnit(run ? { ...cur, x: run.from.x, y: run.from.y } : cur, false);
          this.scene = new Set(events.filter(x => x.type === 'damaged' || x.type === 'objectHit').map(x => x.target));   // attack scene: only the targets (and units a rolling object hits) keep their HP number
          await this.moveBeat(e, events);                          // "<Pokemon>! <Move>!": the plain bubble, or the super-effective cut-in (labs/skirmish/cutin.js)
          st.attackCam(e.unit, [...this.scene]);                 // camera swings to the fight when the banner is gone
          // a charge move (Waza movement 0) slides along the attack facing to core's landing cell (e.land); null = none
          const charge = e.land !== undefined;
          if (this.levels) {   // T3: the chosen move's own scene (ROM move, or the template of an early move); a self stat move shows only its arrows
            const mv = this.S.data.moves[e.move], self = mv?.stageEffect?.target === 'user', fxi = fxMoveIndex(this.pack, this.S, e.move);
            if (self) { await sleep(200 / this.speed); break; }
            await st.lunge(e.unit, charge ? e.dir : this.attackFacing(prev, e, events), { ...(charge ? { land: e.land } : {}), ...(fxi != null ? { moveIndex: fxi } : {}) }); break;
          }
          await st.lunge(e.unit, charge ? e.dir : this.attackFacing(prev, e, events), charge ? { land: e.land } : undefined); break;
        }
        case 'damaged': {
          const before = hpOf.get(e.target) ?? 0, left = Math.max(0, before - e.damage); hpOf.set(e.target, left);
          const pr = this.pendingPred?.get(e.target);
          if (pr && !e.blocked) this.checks.push({ attacker: e.unit, target: e.target, hit: e.hit, damage: e.damage, min: pr.min, max: pr.max, mid: pr.mid, hitPct: pr.hit,
            ok: !e.hit || (e.damage >= pr.min && e.damage <= pr.max) });
          if (e.hit && !e.blocked) { const dealt = Math.min(e.damage, before); this.stats.get(e.unit).dmg += dealt; this.stats.get(e.target).taken += dealt; }
          if (!e.hit || e.blocked) {       // a miss, or an ability stopped it (shown as a miss with the ability's name)
            const by = events.slice(i + 1).find(x => x.type === 'ability' && BLOCKERS.includes(x.effect) && x.unit === e.target);
            const why = e.blocked ? ` <span class="dim">(${this.ab(by ? by.ability : this.abOf(e.target))}: ${e.blocked === 'immune' ? 'immune' : e.blocked === 'perception' ? 'perceived' : 'dodged'})</span>` : '';
            this.log(`&nbsp;&nbsp;${name(e.target)} dodges. <span class="dim">Miss</span>${why}`);
            if (st.hud?.ready) st.cellText(e.target, 'miss'); else st.floatText(e.target, 'Miss', '#cbd5e1');
            await sleep(300 / this.speed); break;
          }
          const tags = [];
          if (e.effectiveness > 100) tags.push('Super effective!');
          else if (e.effectiveness === 0) tags.push('No effect');
          else if (e.effectiveness < 100) tags.push('Not very effective');
          if (e.crit) tags.push('Critical hit!');
          if (e.pos) {   // DESIGN visibility (user 2026-12-03): which positioning factors applied, with the damage chain's own percentages
            const sg = v => (v > 0 ? '+' : '') + v + '%', pos = e.pos;
            if (pos.flank) tags.push(`${pos.flank >= 20 ? 'Back attack' : 'Side attack'} ${sg(pos.flank)}`);
            if (pos.height) tags.push(`${pos.height > 0 ? 'High ground' : 'Low ground'} ${sg(pos.height)}`);
            if (pos.terrain) tags.push(`Favourite terrain ${sg(pos.terrain)}`);
          }
          this.log(`&nbsp;&nbsp;${name(e.target)} takes <b>${e.damage}</b> (${left} HP left)${tags.length ? ' - ' + tags.join(' ') : ''}${e.strikes > 1 ? ` <span class="dim">(${e.strikes} strikes)</span>` : ''}`);
          let d = 0;
          const key = { 'Super effective!': 'super', 'No effect': 'noeffect', 'Not very effective': 'notvery', 'Critical hit!': 'crit' };
          for (const t of tags) {
            if (st.hud?.ready) st.cellText(e.target, key[t], (d += 220));
            else st.floatText(e.target, t, t.startsWith('Super') ? '#ffa94d' : '#9aa4b2', false, (d += 220));
          }
          const dn = st.damageNumber(e.target, e.damage);        // the number drops in on the HP number, which then counts down
          await st.flash(e.target);
          await st.countHp(e.target, left); await dn; await sleep(100 / this.speed); break;
        }
        case 'dashed':                                             // design dash (before the hit: the gap closes; after: hit and run): the linear slide of a displaced unit
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.phase === 'before' ? 'dashes' : 'retreats'} to (${e.to.x}, ${e.to.y}).`); st.follow(e.unit); await st.displace(e.unit, e.to, 14); break;
        case 'pushed':                                             // design push / pull: the slide itself is the `displaced` event that follows; here only the blocked case is told
          if (e.blocked) this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.from.x === e.to.x && e.from.y === e.to.y ? "can't be " + (e.direction === 'toward' ? 'pulled' : 'pushed') : 'is stopped'}.`); break;
        case 'displaced':                                          // Volt Switch partner (state 5 kind 14) or a knockback push (kind 13)
          this.log(`&nbsp;&nbsp;${name(e.unit)} is ${e.push ? 'pushed' : 'moved'} to (${e.to.x}, ${e.to.y}).`); await st.displace(e.unit, e.to, e.push ? 13 : 14); break;
        case 'ko': if (attacker != null) this.stats.get(attacker).kos++;
          this.log(`&nbsp;&nbsp;${name(e.unit)} is knocked out!`); await st.kill(e.unit); break;
        case 'ability': await this.abilityEvent(e, events, i, hpOf, hpTo, maxOf); break;
        case 'statChange': {   // T3 (levels): arrows on the unit + the ROM-font message ("<Pokemon>'s Defense fell!")
          const pname = this.names.get(e.unit)?.name ?? '?', text = statMessage(pname, e);   // plain name here: the log escapes it, the window takes runs (never the HTML span of uname)
          this.log(`&nbsp;&nbsp;${name(e.unit)}${esc(text.slice(pname.length))}${e.atLimit ? '' : ` <span class="dim">(${STAT_NAME[e.stat]} ${e.stage > 0 ? '+' : ''}${e.stage})</span>`}`);
          if (!e.atLimit) { stageArrows(st, e.unit, e.stat, e.direction === 'rose', Math.abs(e.stages) >= 2 ? 2 : 1); this.hud(); }
          await this.ui.docks?.say([[{ text: pname, col: ['#345df7', '#c7d7e7'] }, { text: text.slice(pname.length), col: ['#3c3c3c', '#dfd7d7'] }]]); break;   // unit name in the message window's Pokemon blue (battlemsg.js COL.unit)
        }
        case 'statMissed': this.log(`&nbsp;&nbsp;${name(e.unit)}'s move missed ${name(e.target)}.`); st.floatText(e.target, 'Miss', '#9aa4b2'); await sleep(300 / this.speed); break;
        // 9.26 effect events (design choice, not ROM): messages in the ROM font (docs.say) + the animation HP tracking (hpOf) so the HP bars never go stale
        case 'recoil': {
          const before = hpOf.get(e.unit) ?? 0, left = Math.max(0, before - e.amount); this.stats.get(e.unit).taken += Math.min(e.amount, before);
          this.log(`&nbsp;&nbsp;${name(e.unit)} is hurt by recoil: <b>${e.amount}</b> (${left} HP left)`);
          const dn = st.damageNumber(e.unit, e.amount); hpOf.set(e.unit, left); await st.countHp(e.unit, left); await dn;
          await this.sayUnit(e.unit, ' was hurt by recoil!'); break;
        }
        case 'drained': case 'healed': {
          const to = Math.min(maxOf(e.unit), e.hp ?? ((hpOf.get(e.unit) ?? 0) + e.amount));
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.type === 'drained' ? `drains ${e.amount} HP from ${name(e.target)}` : e.amount ? `restores ${e.amount} HP` : 'is already at full HP'}.`);
          if (e.amount > 0) await hpTo(e.unit, to); else hpOf.set(e.unit, to);
          await this.sayUnit(e.unit, e.type === 'drained' ? ' regained health!' : e.amount ? "'s HP was restored!" : "'s HP is already full!"); break;
        }
        case 'multiHit': {
          this.log(`&nbsp;&nbsp;Hit ${e.landed} time${e.landed === 1 ? '' : 's'}!`);
          await this.ui.docks?.say([[{ text: `Hit ${e.landed} time${e.landed === 1 ? '' : 's'}!`, col: ['#3c3c3c', '#dfd7d7'] }]]); break;
        }
        case 'aoeResult': {   // DESIGN aoe_mode (9.34)
          const text = e.mode === 'split' ? `The attack was split between ${e.targets.length} targets!` : `The attack struck ${this.names.get(e.chosen)?.name ?? 'a target'}!`;
          this.log(`&nbsp;&nbsp;${esc(text)}`); await this.ui.docks?.say([[{ text, col: ['#3c3c3c', '#dfd7d7'] }]]); break;
        }
        case 'ohko': {
          const text = e.result === 'ko' ? "It's a one-hit KO!" : e.result === 'missed' ? 'The attack missed!' : 'It had no effect!';
          this.log(`&nbsp;&nbsp;${esc(text)}`); await this.ui.docks?.say([[{ text, col: ['#3c3c3c', '#dfd7d7'] }]]); break;
        }
        case 'statusInflicted': {
          this.log(`&nbsp;&nbsp;${name(e.unit)} is ${STATUS_VERB[e.status] || 'afflicted'}${e.by != null && e.by !== e.unit ? ` by ${name(e.by)}` : ''}!`);
          await this.statusFx(e.unit, e.status, statusEffectId(e.status), e.count); break;
        }
        case 'passive': await this.passiveEvent(e, hpOf, hpTo, maxOf); break;
        case 'statusBlocked':
          if (e.reason === 'passive') break;   // the passive event right before it carries the message
          this.log(`&nbsp;&nbsp;${name(e.unit)} is not ${STATUS_VERB[e.status] || 'afflicted'}: protected by ${BLOCK_TEXT[e.reason] || e.reason}. <span class="dim">No effect</span>`);
          if (st.hud?.ready) st.cellText(e.unit, 'noeffect'); else st.floatText(e.unit, 'No effect', '#9aa4b2');
          await sleep(300 / this.speed); break;
        case 'statusCured':
          this.log(`&nbsp;&nbsp;${name(e.unit)} recovers from ${STATUS_NAMES[e.status].toLowerCase()}${CURE_TEXT[e.reason] || ''}.`);
          await this.statusFx(e.unit, 0, CURE_EFFECT); break;
        case 'statusDamage': {
          const before = hpOf.get(e.unit) ?? 0, left = Math.max(0, before - e.damage);
          this.stats.get(e.unit).taken += Math.min(e.damage, before);
          this.log(`&nbsp;&nbsp;${name(e.unit)} is hurt by ${STATUS_NAMES[e.status].toLowerCase()}: <b>${e.damage}</b> (${left} HP left)`);
          const dn = st.damageNumber(e.unit, e.damage);
          await st.statusFlash(e.unit);
          hpOf.set(e.unit, left); await st.countHp(e.unit, left); await dn; await sleep(100 / this.speed); break;
        }
        // design weather zones: a ROM-font message + the HUD chip (hud() below); sand / hail chip is a status-style flash. Trap: held / chip / let go.
        case 'zoneStarted': case 'zoneEnded': {
          const z = ZONE_TEXT[e.zone], text = e.type === 'zoneStarted' ? z.start : e.reason === 'replaced' ? z.end : z.end;
          if (e.type === 'zoneEnded' && e.reason === 'replaced') { this.log(`&nbsp;&nbsp;${esc(z.end)}`); break; }   // the new weather's message follows at once
          this.log(`&nbsp;&nbsp;${esc(text)}`); this.hud(); await this.ui.docks?.say([[{ text, col: ['#3c3c3c', '#dfd7d7'] }]]); break;
        }
        case 'zoneDamage': {
          const before = hpOf.get(e.unit) ?? 0, left = Math.max(0, before - e.damage);
          this.stats.get(e.unit).taken += Math.min(e.damage, before);
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${ZONE_TEXT[e.zone].chip}: <b>${e.damage}</b> (${left} HP left)`);
          const dn = st.damageNumber(e.unit, e.damage); await st.statusFlash(e.unit);
          hpOf.set(e.unit, left); await st.countHp(e.unit, left); await dn; await sleep(100 / this.speed); break;
        }
        // design cell effects: layers on cells drawn by cellfx.js; ROM-font messages once per kind and action; hazard / pool damage like a status hit
        case 'cellLayerAdded': case 'cellLayerRemoved': case 'cellLayerTriggered': {
          if (!e._drawn) {   // the whole run of added / removed layers is drawn at once (the ripple), before the first message waits for a click
            const run = e.type === 'cellLayerTriggered' ? [e] : events.slice(i).filter((x, k, all) => all.slice(0, k + 1).every(y => y.type === 'cellLayerAdded' || y.type === 'cellLayerRemoved'));
            for (const x of run) { st.cellfx?.apply(x, this._cellOrigin); x._drawn = true; }
          }
          const cm = CELL_MSG[e.kind] || {}, say = async (text) => { this.log(`&nbsp;&nbsp;${esc(text)}`); await this.ui.docks?.say([[{ text, col: ['#3c3c3c', '#dfd7d7'] }]]); };
          if (e.type === 'cellLayerAdded') { const key = `add:${e.kind}:${e.by}:${e.move}`; if (!this._cellMsg.has(key) && e.cause !== 'refreshed') { this._cellMsg.add(key); if (cm.add) await say(cm.add); } }
          else if (e.type === 'cellLayerRemoved') { const key = `rem:${e.kind}:${e.reason}`; if (!this._cellMsg.has(key) && e.reason !== 'replaced') { this._cellMsg.add(key); const t = e.reason === 'absorbed' ? null : e.reason === 'cleared' ? `The ${CELL_NAME[e.kind] ?? 'layer'} got cleared away!` : cm.gone; if (t) await say(t); } }
          else {
            const r = e.result || {}, pn = this.names.get(e.unit)?.name ?? '?';
            if (r.damage) {
              const before = hpOf.get(e.unit) ?? 0, left = Math.max(0, before - r.damage); this.stats.get(e.unit).taken += Math.min(r.damage, before);
              this.log(`&nbsp;&nbsp;${esc((cm.hurt ? cm.hurt(pn) : `${pn} is hurt by the ${CELL_NAME[e.kind]}!`))} <b>${r.damage}</b> (${left} HP left)`);
              const dn = st.damageNumber(e.unit, r.damage); await st.statusFlash(e.unit); hpOf.set(e.unit, left); await st.countHp(e.unit, left); await dn; await sleep(100 / this.speed);
            } else if (r.heal) {
              const before = hpOf.get(e.unit) ?? 0; this.log(`&nbsp;&nbsp;${esc(cm.heal ? cm.heal(pn) : `${pn} was healed.`)} <b>+${r.heal}</b>`); await hpTo(e.unit, Math.min(maxOf(e.unit), before + r.heal)); await sleep(100 / this.speed);
            } else if (r.blocked === 'absorbed' && cm.absorb) await say(cm.absorb(pn));
          }
          break;
        }
        // design charge turns: the charge turn plays no move scene; our own English wording [G]
        case 'charging': {
          const pname = this.names.get(e.unit)?.name ?? '?', text = `${pname} ${{ underground: 'burrowed underground', airborne: 'flew up high', underwater: 'dived underwater', shadow: 'vanished into shadow' }[e.hide] ?? 'is charging power'}!`;
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${esc(text.slice(pname.length))}`); await this.ui.docks?.say([[{ text: pname, col: ['#345df7', '#c7d7e7'] }, { text: text.slice(pname.length), col: ['#3c3c3c', '#dfd7d7'] }]]); break;
        }
        // DESIGN type-A two-turn moves (src/away.ts): the user (and a Sky Drop target) leaves the board, later lands next to its target. PLACEHOLDER presentation: fade out / fade in + log lines [G]
        case 'leftArena': {
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${{ underground: 'burrowed underground', airborne: 'flew up high', underwater: 'dived underwater', shadow: 'vanished into shadow' }[e.hide] ?? 'left the arena'}!`);
          if (e.carried != null) this.log(`&nbsp;&nbsp;${name(e.carried)} was carried off!`);
          await st.vanishUnit(e.unit); if (e.carried != null) await st.vanishUnit(e.carried);
          await this.sayUnit(e.unit, ` ${{ underground: 'burrowed underground', airborne: 'flew up high', underwater: 'dived underwater', shadow: 'vanished into shadow' }[e.hide] ?? 'left the arena'}!`); break;
        }
        case 'returned': {
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.reason === 'strike' ? 'drops in to strike' : e.reason === 'cancelled' ? 'comes back (the strike was cancelled)' : 'is back'}.`);
          st.follow(e.unit); await st.teleportTo(e.unit, e.to); if (e.carried != null && e.carriedTo) await st.teleportTo(e.carried, e.carriedTo); this.hud(); break;
        }
        case 'chargedHit': this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.instant ? 'needs no charge' : 'unleashes the charged attack'}!`); break;
        case 'chargeCancelled': this.log(`&nbsp;&nbsp;${name(e.unit)} loses its charge.`); break;
        case 'trapped': this.log(`&nbsp;&nbsp;${name(e.unit)} is trapped by ${name(e.by)}!`); await this.ui.docks?.say([[{ text: `${this.names.get(e.unit)?.name ?? '?'} was trapped!`, col: ['#3c3c3c', '#dfd7d7'] }]]); break;
        case 'rooted': st.addRooted(e.unit, 1); this.log(`&nbsp;&nbsp;${name(e.unit)} is rooted by ${name(e.by)}: it cannot move.`); st.floatText(e.unit, 'Rooted', '#c9a0ff'); await this.ui.docks?.say([[{ text: `${this.names.get(e.unit)?.name ?? '?'} cannot move!`, col: ['#3c3c3c', '#dfd7d7'] }]]); break;   // DESIGN Rooted (core/src/roots.ts): ROM font window like the trap
        case 'rootDamage': {
          const before = hpOf.get(e.unit) ?? 0, left = Math.max(0, before - e.damage);
          this.stats.get(e.unit).taken += Math.min(e.damage, before);
          this.log(`&nbsp;&nbsp;${name(e.unit)} is hurt by the web: <b>${e.damage}</b> (${left} HP left)`);
          const dn = st.damageNumber(e.unit, e.damage); await st.statusFlash(e.unit);
          hpOf.set(e.unit, left); await st.countHp(e.unit, left); await dn; await sleep(100 / this.speed); break; }
        case 'rootEnded': st.addRooted(e.unit, -1); this.log(`&nbsp;&nbsp;${name(e.unit)} is free to move${e.reason === 'displaced' ? ' (pushed away)' : e.reason === 'userDown' ? ' (its captor fell)' : e.reason === 'userMoved' ? ' (the lock was left)' : ' (the lock was dropped)'}.`); break;
        case 'trapDamage': {
          const before = hpOf.get(e.unit) ?? 0, left = Math.max(0, before - e.damage);
          this.stats.get(e.unit).taken += Math.min(e.damage, before);
          this.log(`&nbsp;&nbsp;${name(e.unit)} is hurt by the hold: <b>${e.damage}</b> (${left} HP left)`);
          const dn = st.damageNumber(e.unit, e.damage); await st.statusFlash(e.unit);
          hpOf.set(e.unit, left); await st.countHp(e.unit, left); await dn; await sleep(100 / this.speed); break;
        }
        // DESIGN wave-1 effects: messages only, our own wording; HP-changing events keep the animation HP tracking (hpOf) in step
        case 'healedBy': case 'regenTick': {
          const to = Math.min(maxOf(e.unit), e.hp);
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.amount ? `restores ${e.amount} HP` : 'is already at full HP'}${e.type === 'healedBy' ? ` (from ${name(e.by)})` : ''}.`);
          if (e.amount > 0) await hpTo(e.unit, to); else hpOf.set(e.unit, to);
          await this.sayUnit(e.unit, e.amount ? "'s HP was restored!" : "'s HP is already full!"); break;
        }
        case 'stagesChanged': this.log(`&nbsp;&nbsp;${name(e.unit)}'s stat changes ${{ reset: 'were reset', copy: 'were copied', swap: 'were swapped', invert: 'were inverted', set: 'were set' }[e.op]}.`); this.hud(); await this.sayUnit(e.unit, `'s stat changes ${{ reset: 'were eliminated', copy: 'were copied', swap: 'were swapped', invert: 'were turned upside down', set: 'were set' }[e.op]}!`); break;
        case 'moveFailed': this.log(`&nbsp;&nbsp;But it failed${{ hp_low: ' (not enough HP)', stat_max: ' (nothing can go higher)', not_higher: ' (the target has no more HP)', already: ' (already affected)', immune: ' (no effect on it)', no_last_move: ' (it has not used a move yet)', no_room: ' (no free cell nearby)', not_first: ' (it only works on the first attack of the battle)', not_attacking: ' (the target was not about to attack)', acted: ' (the target has already acted this round)', no_target: '', no_item: ' (it holds no item to throw)', already_rooted: '', root_cooldown: '', already_disabled: ` (${e.target !== undefined ? name(e.target) : 'the target'} already has a disabled move)` }[e.reason] ?? ''}.`); st.floatText(e.unit, 'Failed', '#9aa4b2'); await sleep(300 / this.speed); break;
        case 'regenSet': this.log(`&nbsp;&nbsp;${name(e.unit)} will recover HP over time.`); await this.sayUnit(e.unit, ' will recover HP over time!'); break;
        case 'regenEnded': this.log(`&nbsp;&nbsp;${name(e.unit)} stops recovering HP.`); break;
        case 'perishSet': this.log(`&nbsp;&nbsp;${name(e.unit)} heard the perish song: ${e.count} turn${e.count === 1 ? '' : 's'} left.`); await this.sayUnit(e.unit, ' heard the perish song!'); break;
        case 'perishCount': this.log(`&nbsp;&nbsp;${name(e.unit)}'s perish count fell to ${e.count}.`); st.floatText(e.unit, String(e.count), '#c9a0ff'); await sleep(250 / this.speed); break;
        case 'yawnSet': this.log(`&nbsp;&nbsp;${name(e.unit)} grew drowsy.`); await this.sayUnit(e.unit, ' grew drowsy!'); break;
        case 'yawnEnded': if (!e.asleep) this.log(`&nbsp;&nbsp;${name(e.unit)} shook off the drowsiness.`); break;
        case 'attractSet': this.log(`&nbsp;&nbsp;${name(e.unit)} fell in love with ${name(e.by)}!`); st.floatText(e.unit, 'In love', '#ff9ac8'); await this.sayUnit(e.unit, ' fell in love!'); break;
        // DESIGN locks / repositioning: messages only, our own wording
        case 'lockApplied': { const L = { taunt: 'is taunted', encore: 'must repeat its move', disable: 'has a move disabled', torment: 'is tormented', imprison: 'seals the enemy moves it knows', heal_block: 'cannot heal', embargo: 'cannot use its item', rampage: 'goes on a rampage' }[e.lock]; this.log(`&nbsp;&nbsp;${name(e.unit)} ${L} (${e.turns} turn${e.turns === 1 ? '' : 's'}).`); st.floatText(e.unit, e.lock.replace('_', ' '), '#c9a0ff'); await this.ui.docks?.say([[{ text: this.names.get(e.unit)?.name ?? '?', col: ['#345df7', '#c7d7e7'] }, { text: lockMessage('', e), col: ['#3c3c3c', '#dfd7d7'] }]]); break; }   // ROM font window; the chip on the plate / Info page shows the turns left
        case 'lockEnded': this.log(`&nbsp;&nbsp;${name(e.unit)}'s ${e.lock.replace('_', ' ')} ${e.reason === 'cured' ? 'was cured' : 'wore off'}.`); if (this.S.units.some(x => x.id === e.unit)) await this.sayUnit(e.unit, lockEndMessage('', e)); break;
        case 'teleported':   // Teleport (move 78): vanish at the source, appear on the destination (stage.teleportTo), then the message
          this.log(`&nbsp;&nbsp;${name(e.unit)} teleported to (${e.to.x}, ${e.to.y}).`); st.follow(e.unit); await st.teleportTo(e.unit, e.to); await this.sayUnit(e.unit, ' teleported!'); this.hud(); break;
        case 'scattered':   // the slide of a displaced unit (dash / push slide), then the message
          this.log(`&nbsp;&nbsp;${name(e.unit)} was scattered to (${e.to.x}, ${e.to.y}).`); st.follow(e.unit); await st.displace(e.unit, e.to, 14); await this.sayUnit(e.unit, scatterMessage('')); this.hud(); break;
        case 'itemThrown': { const nm = this.pack?.itemNames?.[e.item] ?? 'its held item'; this.log(`&nbsp;&nbsp;${name(e.unit)} threw <b>${esc(nm)}</b>${this.S.units.find(x => x.id === e.unit)?.side === this.sides[0] ? ': it is gone for good.' : '.'}`); break; }
        case 'itemMoved': this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.to < 0 ? 'lost its held item' : 'now holds an item'} (this battle only).`); break;
        case 'helped': this.log(`&nbsp;&nbsp;${name(e.unit)} is ready to hit harder (Helping Hand).`); break;
        case 'abilityChanged': this.log(`&nbsp;&nbsp;${name(e.unit)}'s ability changed.`); break;
        case 'mimicked': this.log(`&nbsp;&nbsp;${name(e.unit)} copied a move.`); break;
        case 'lingerSet': this.log(`&nbsp;&nbsp;${name(e.unit)} ${{ seed: 'was seeded', nightmare: 'fell into a nightmare', curse: 'was cursed', bond: 'is bound to its attacker', grudge: 'holds a grudge' }[e.effect]}!`); await this.sayUnit(e.unit, ` ${{ seed: 'was seeded!', nightmare: 'began having a nightmare!', curse: 'was cursed!', bond: 'is trying to take its foe down with it!', grudge: 'is holding a grudge!' }[e.effect]}`); break;
        case 'pursuitSet': st.setStance(e.unit, true); this.log(`&nbsp;&nbsp;${name(e.unit)} takes a stance: it will strike the first enemy that tries to flee.`); st.floatText(e.unit, 'Pursuit', '#ff8a5c'); await this.sayUnit(e.unit, ' readied a pursuit!'); break;
        case 'pursuitStrike': st.setStance(e.unit, false); this.log(`&nbsp;&nbsp;${name(e.unit)} strikes ${name(e.target)} as it tries to flee!`); await this.sayUnit(e.target, ' tried to flee, but was caught!'); break;
        case 'pursuitBlocked': this.log(`&nbsp;&nbsp;${name(e.unit)} cannot go on: the way is blocked.`); break;
        case 'pursuitEnded': st.setStance(e.unit, false); this.log(`&nbsp;&nbsp;${name(e.unit)}'s stance ${e.reason === 'wasted' ? 'was wasted: nobody fled' : 'broke: it was moved'}.`); break;
        case 'grudgeSealed': this.log(`&nbsp;&nbsp;${name(e.unit)} can never use ${this.S.data?.moves?.[e.move]?.name ?? 'that move'} again: ${name(e.by)}'s grudge sealed it!`); await this.sayUnit(e.unit, ' was sealed from its move by the grudge!'); break;
        case 'lingerDamage': {
          if (e.effect === 'bond') { this.log(`&nbsp;&nbsp;${name(e.unit)} was taken down with ${name(e.by)}!`); await st.statusFlash(e.unit); hpOf.set(e.unit, 0); await this.sayUnit(e.unit, ' was taken down with its foe!'); break; }
          const before = hpOf.get(e.unit) ?? 0; hpOf.set(e.unit, e.hp);
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${{ seed: 'is sapped by Leech Seed', nightmare: 'is locked in a nightmare', curse: 'is afflicted by the curse' }[e.effect]}: <b>${e.amount}</b> (${e.hp} HP left)`);
          const dn = st.damageNumber(e.unit, e.amount); await st.statusFlash(e.unit); await st.countHp(e.unit, e.hp); await dn;
          if (e.by != null && e.healed) { hpOf.set(e.by, Math.min(maxOf(e.by), (hpOf.get(e.by) ?? 0) + e.healed)); await st.countHp(e.by, hpOf.get(e.by)); }
          void before; await sleep(100 / this.speed); break;
        }
        case 'lingerEnded': this.log(`&nbsp;&nbsp;${name(e.unit)} is free of the ${e.effect === 'seed' ? 'seed' : e.effect}.`); break;
        case 'levitated': this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.grounded ? 'was knocked to the ground' : e.tk ? 'was lifted by telekinesis' : 'is floating'}!`); await this.sayUnit(e.unit, e.grounded ? ' fell to the ground!' : ' floated up!'); break;
        case 'stockpiled': this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.op === 'add' ? `stockpiled ${e.stock}` : e.op === 'swallow' ? 'swallowed the stockpile' : 'spat up the stockpile'}.`); break;
        case 'provoked': this.log(`&nbsp;&nbsp;${name(e.unit)} is provoked: it must attack before it can move!`); await this.sayUnit(e.unit, ' was provoked!'); break;
        case 'snatchSet': this.log(`&nbsp;&nbsp;${name(e.unit)} waits to snatch moves!`); await this.sayUnit(e.unit, ' waits for a move to steal!'); break;
        case 'snatchReflected': this.log(`&nbsp;&nbsp;${name(e.unit)} snatched the effect and sent it back to ${name(e.to)}!`); break;
        case 'snatchMirrored': this.log(`&nbsp;&nbsp;${name(e.unit)} snatched ${name(e.from)}'s ${e.what === 'heal' ? 'heal' : 'boost'}!`); break;
        case 'roomStarted': this.log(e.room === 'trick' ? `&nbsp;&nbsp;Trick Room: the Move ranking is reversed for ${e.turns} rounds.` : `&nbsp;&nbsp;Magic Room: items stop working for ${e.turns} rounds.`); break;
        case 'roomEnded': this.log(e.room === 'trick' ? '&nbsp;&nbsp;Trick Room ended.' : '&nbsp;&nbsp;Magic Room ended.'); break;
        case 'meFirstSet': this.log(`&nbsp;&nbsp;${name(e.unit)} readies itself to strike first!`); break;
        case 'meFirstUsed': this.log(`&nbsp;&nbsp;${name(e.unit)} cut in with ${esc(this.S.data.moves[e.move]?.name ?? '?')} first!`); break;
        case 'sideStageEnded': this.log('&nbsp;&nbsp;The tailwind died down.'); break;
        case 'moveChosen': { const mn = esc(this.S.data.moves[e.move]?.name ?? `move ${e.move}`); this.log(`&nbsp;&nbsp;${name(e.unit)} calls ${mn}!`); break; }
        case 'bideStarted': this.log(`&nbsp;&nbsp;${name(e.unit)} is storing energy!`); await this.sayUnit(e.unit, ' is storing energy!'); break;
        case 'bideReleased': this.log(`&nbsp;&nbsp;${name(e.unit)} unleashes energy: <b>${e.damage}</b>.`); break;
        case 'levitateEnded': this.log(`&nbsp;&nbsp;${name(e.unit)} floats back down.`); break;
        case 'critBoosted': this.log(`&nbsp;&nbsp;${name(e.unit)} is getting pumped! (crit stage +${e.stages})`); await this.sayUnit(e.unit, ' is getting pumped!'); break;
        case 'hpSplit': { this.log(`&nbsp;&nbsp;${name(e.unit)} and ${name(e.with)} shared their pain.`); hpOf.set(e.unit, e.hp); hpOf.set(e.with, e.withHp); await Promise.all([st.countHp(e.unit, e.hp), st.countHp(e.with, e.withHp)]); await this.sayUnit(e.unit, ' shared the pain!'); break; }
        case 'quashed': this.log(`&nbsp;&nbsp;${name(e.unit)} will have to act last.`); break;
        case 'swapped': {   // both units slide to the other's cell together (old cells from the state before the action)
          const a = prev.units.find(x => x.id === e.unit), b = prev.units.find(x => x.id === e.with);
          this.log(`&nbsp;&nbsp;${name(e.unit)} swapped places with ${name(e.with)}${e.passed ? ' and passed its stat changes' : ''}.`);
          if (a && b) await Promise.all([st.displace(e.unit, { x: b.x, y: b.y }, 14), st.displace(e.with, { x: a.x, y: a.y }, 14)]);
          await this.ui.docks?.say([[{ text: swapMessage(this.names.get(e.unit)?.name ?? '?', this.names.get(e.with)?.name ?? '?'), col: ['#3c3c3c', '#dfd7d7'] }]]); this.hud(); break;
        }
        case 'afterMoveReady': this.log(`&nbsp;&nbsp;${name(e.unit)} struck first and may still move ${e.cells} cell${e.cells === 1 ? '' : 's'}.`); break;
        case 'attractEnded': this.log(`&nbsp;&nbsp;${name(e.unit)} is no longer infatuated.`); break;
        case 'selfKo': this.log(`&nbsp;&nbsp;${name(e.unit)} fainted from its own move.`); break;
        // design guard family: messages only, no new art [G wording]
        case 'protected': this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.variant === 'endure' ? 'braces itself' : 'is protected'}!`); st.floatText(e.unit, e.variant === 'endure' ? 'Endure' : 'Protect', '#9fd8ff'); await sleep(250 / this.speed); break;
        case 'blockedHit': this.log(`&nbsp;&nbsp;${name(e.target)} ${e.reason === 'substitute' ? "'s decoy stops the move" : 'protects itself'}!`); st.floatText(e.target, e.reason === 'substitute' ? 'Blocked by decoy' : 'Blocked', e.reason === 'substitute' ? '#ffd6f0' : '#9fd8ff'); if (e.reason === 'substitute') st.setDecoy(e.target, st.views.get(e.target)?.sub || 0, 'hit'); await sleep(300 / this.speed); break;
        case 'endured': this.log(`&nbsp;&nbsp;${name(e.unit)} endured the hit!`); break;
        case 'substituteStarted': this.log(`&nbsp;&nbsp;${name(e.unit)} puts up a decoy (${e.hp} HP, cost ${e.cost}).`); st.floatText(e.unit, 'Decoy', '#ffd6f0'); this.stats.get(e.unit).taken += e.cost; hpOf.set(e.unit, e.unitHp); st.setDecoy(e.unit, e.hp, 'raise'); await st.countHp(e.unit, e.unitHp); await sleep(300 / this.speed); break;
        case 'substituteHit': this.log(`&nbsp;&nbsp;${name(e.target)}'s decoy takes <b>${e.damage}</b>${e.broken ? '' : ` (${e.hp} left)`}.`); st.floatText(e.target, String(e.damage), '#ffd6f0'); if (!e.broken) st.setDecoy(e.target, e.hp, 'hit'); await sleep(300 / this.speed); break;
        case 'substituteBroken':   // a breaking hit keeps the marker until here, then it shatters
          this.log(`&nbsp;&nbsp;${name(e.unit)}'s decoy broke!`); st.setDecoy(e.unit, 0, 'break'); st.floatText(e.unit, 'Decoy broke!', '#ffd6f0', false, 200); await sleep(450 / this.speed); break;
        case 'counterReady': this.log(`&nbsp;&nbsp;${name(e.unit)} waits to ${e.against === 'any' ? 'return any hit' : `counter a ${e.against} hit`}.`); await sleep(250 / this.speed); break;
        case 'countered': {
          const before = hpOf.get(e.target) ?? 0, left = Math.max(0, e.hp);
          this.log(`&nbsp;&nbsp;${name(e.unit)} ${e.reason === 'punish' ? 'pricks' : 'returns the damage to'} ${name(e.target)}: <b>${e.damage}</b> (${left} HP left)`);
          this.stats.get(e.target).taken += Math.min(e.damage, before);
          const dn = st.damageNumber(e.target, e.damage); await st.statusFlash(e.target);
          hpOf.set(e.target, left); await st.countHp(e.target, left); await dn; await sleep(100 / this.speed); break;
        }
        case 'screenStarted': this.log(`&nbsp;&nbsp;${SCREEN_NAME[e.kind]} goes up for side ${e.side} (${e.turns} rounds).`); this.hud(); await this.ui.docks?.say([[{ text: `${SCREEN_NAME[e.kind]} protects the party!`, col: ['#3c3c3c', '#dfd7d7'] }]]); break;
        case 'screenEnded': this.log(`&nbsp;&nbsp;${SCREEN_NAME[e.kind]} fades for side ${e.side}.`); this.hud(); break;
        case 'guardFailed': this.log(`&nbsp;&nbsp;${name(e.unit)}'s move failed (${{ streak: 'used in a row', substituteExists: 'a decoy is already up', lowHp: 'not enough HP', screenActive: 'already active' }[e.reason]}).`); st.floatText(e.unit, 'Failed', '#e5e7eb'); await sleep(250 / this.speed); break;
        case 'guardEnded': break;
        case 'trapEnded': this.log(`&nbsp;&nbsp;${name(e.unit)} is freed${e.reason === 'displaced' ? ' (pushed away)' : e.reason === 'trapperDown' ? ' (its captor fell)' : ''}.`); break;
        case 'actionSkipped':
          this.log(`${name(e.unit)} ${SKIP_TEXT[e.reason] || 'cannot act'}.`);
          st.floatText(e.unit, e.reason === 'sleep' ? 'Zzz...' : e.reason === 'flinch' ? 'Flinched!' : e.reason === 'confusion' ? 'Hurt itself!' : "Can't move!", '#e5e7eb');   // [G] the game's message text is not extracted
          await sleep(450 / this.speed); break;
        case 'flinched':
          this.log(`&nbsp;&nbsp;${name(e.unit)} flinched${e.by != null ? ` (${name(e.by)})` : ''}${e.delayed ? ' <span class="dim">and loses its action this round</span>' : ' and cannot move!'}`);
          await sleep(200 / this.speed); break;
        case 'stageEffect': {
          const ch = CHANNEL_NAME[e.channel] || e.channel, up = e.delta > 0;
          this.log(`&nbsp;&nbsp;${name(e.target)}'s ${ch} ${up ? '&#9650;'.repeat(Math.min(3, e.delta)) + ' rises' : '&#9660;'.repeat(Math.min(3, -e.delta)) + ' falls'}${e.target !== e.unit ? ` <span class="dim">(${name(e.unit)})</span>` : ''}`);
          if (st.hud?.ready) st.cellText(e.target, `${e.channel}_${up ? 'up' : 'down'}`); else st.floatText(e.target, `${ch} ${up ? '+' : '-'}`, up ? '#ffa94d' : '#9aa4b2');
          await sleep(350 / this.speed); break;
        }
        case 'objectDestroyed':                                    // reason swap / deal: a tick handler re-creates an object on the cell (nodes, warps); item: a treasure event follows
          this.log(`&nbsp;&nbsp;${this.objName(e.objType)} at (${e.cell.x}, ${e.cell.y}) ${e.reason ? 'vanishes' : [12, 13, 14].includes(e.objType) ? 'opens' : 'is destroyed'}${e.item ? ' and leaves an item' : ''}.`);
          // a struck Screen whose prop is OBJ084 (compares objA with 0x54): object command 0, frames -1, and the wait (its 30-frame animation)
          // before the room opens; the companion 66 it takes with it gets no command
          if (!e.reason && S.data.gimmicks?.types[e.objType]?.objA === 84) await sleep(st.objectCommand(e.object, 0) / this.speed);
          await this.gfx.destroyed(e);                             // the destroyed object's w18_c effect (the smoke puff 0xA8 for Trees / Rocks / Logs / the Bell)
          st.removeObject(e.object);                               // the prop is detached at once
          st.groups?.struck(e.objType);                            // a Screen: its roof / black wall group fades (labs/shared/mapgroups.js)
          await sleep(150 / this.speed); break;
        case 'objectCreated': {                                    // KO drop of a Treasure Box; unit -1: a tick handler (gimmick 98 spawn, node swap, warp deal)
          await this.gfx.created(e);
          if (e.unit < 0) this.log(`&nbsp;&nbsp;A ${this.objName(e.objType)} appears at (${e.cell.x}, ${e.cell.y}).`);
          else this.log(`&nbsp;&nbsp;${name(e.unit)} drops a ${this.objName(e.objType)} at (${e.cell.x}, ${e.cell.y})${e.item >= 0 ? ` <span class="dim">(holding ${this.pack?.itemNames?.[e.item] || `item ${e.item}`})</span>` : ' <span class="dim">(gold)</span>'}.`);
          const it = objectItem(this.c, S, e.object);
          if (!it || it.type !== e.objType) break;                 // the slot was reused later in the same action: the final state holds another object
          if (e.reason === 'dropped') {                            // Pokemari Ball dropper: command 0x12 (40 frames, its wait), then a 16-frame wait
            await st.changeObject(it); await st.dropObject(e.object, 40); await sleep(16000 / 60 / this.speed); break;
          }
          // KO toss (after sound 0x2F, not played): the box is created on its cell and command 7 moves its prop from the victim's cell with a 1-cell hop
          // over 10 frames, awaited
          await st.changeObject({ ...it, x: e.from.x, y: e.from.y });
          if (e.from.x !== e.cell.x || e.from.y !== e.cell.y) await st.rollObject(e.object, [e.cell], 10 / this.speed, 1);
          // a Fence swapped by the gimmick 112 (its w18_d / w24_b types): object command 0 with 15 frames and the wait
          const wt = S.data.gimmicks?.types[this.c.GT.GIMMICK_112];
          if (e.reason === 'swap' && wt && (e.objType === wt.linked || e.objType === wt.linked2)) await sleep(st.objectCommand(e.object, 0, 0xF) / this.speed);
          await sleep(200 / this.speed); break;
        }
        case 'objectMoved': {                                      // turn tick: gimmick 98, Camera 113, Statue 96
          const to = e.path.length ? e.path[e.path.length - 1] : e.from, GT = this.c.GT;
          this.log(`&nbsp;&nbsp;${this.objName(e.objType)} at (${e.from.x}, ${e.from.y}) moves to (${to.x}, ${to.y}).`);
          const base = objectItem(this.c, S, e.object), it = base && base.type === e.objType ? base : null;
          await this.gfx.moved(e);
          if (e.objType === GT.STATUE) {
            // per cell: facing := direction from -> c, then object command 6 over 8 frames and its wait
            let cur = e.from;
            for (const c of e.path) {
              if (it) await st.changeObject({ ...it, x: cur.x, y: cur.y, facing: c.y < cur.y ? 0 : c.y > cur.y ? 2 : c.x > cur.x ? 1 : 3 });
              await st.rollObject(e.object, [c], 8 / this.speed); cur = c;
            }
          } else if (e.objType === GT.GIMMICK_54) {
            // step-on: command 0x0E per cell over v = 6, 10, 14 ... (+4, capped 20) frames with the rider attached 
            const fr = e.path.map((_, k) => Math.min(6 + 4 * k, 20) / this.speed);
            await st.driftCarry(e.object, e.rider, e.from, e.path, fr, this.c.liftHeight(S.data, { ...S.objects[e.object], lift: true }));
          } else if (e.objType === GT.CAMERA) await st.rollObject(e.object, e.path, 12 / this.speed);   // command 6, 12 frames per step, then the facing
          else {                                                   // gimmick 98: command 0x16 over 8 * d frames, d = floor(distance)
            const d = Math.floor(Math.hypot(to.x - e.from.x, to.y - e.from.y));
            if (d > 0) await st.rollObject(e.object, [to], 8 * d / this.speed);
          }
          if (it) await st.changeObject({ ...it, x: to.x, y: to.y, facing: Math.max(0, e.facing) });
          break;
        }
        case 'objectWarning': {                                    // the Volcano's warning tick : pan to the map centre, shake mode 3 (sound w20_b not played)
          this.log(`&nbsp;&nbsp;The ${this.objName(e.objType)} rumbles...`);
          await this.gfx.warning(); break;
        }
        case 'objectRolled': {                                     // Log / Boulder / Pokemari Ball
          const to = e.path.length ? e.path[e.path.length - 1] : e.from;
          this.log(`&nbsp;&nbsp;${this.objName(e.objType)} at (${e.from.x}, ${e.from.y}) ${e.end === 'stay' ? `rolls to (${to.x}, ${to.y})` : e.end === 'edge' ? `${e.path.length ? `rolls to (${to.x}, ${to.y}) and ` : ''}falls off the edge of the board` : e.end === 'sink' ? `rolls into the water at (${to.x}, ${to.y}) and sinks` : e.fall ? `rolls off a ${e.fall}-level drop onto (${to.x}, ${to.y}) and breaks` : e.blockedBy ? `breaks against the box at (${e.blockedBy.x}, ${e.blockedBy.y})` : e.path.length ? `rolls to (${to.x}, ${to.y}) and breaks` : 'breaks'}.`);
          const ball = e.objType === this.c.GT.POKEMARI_BALL, frames = ball ? 8 : S.objects?.[e.object]?.mode === 2 ? 6 : 4;
          // DESIGN CHOICES, NOT ROM (owner, 2026-12-22): the edge fall, the sinking, the cliff fall and the break at an item box play through rollfall.js
          const physics = e.end === 'edge' || e.end === 'sink' || !!e.fall || !!e.blockedBy, kind = e.objType === 93 ? 'boulder' : 'log';
          // the Ball hops cell by cell (command 0x13, 1.5 cells); the ROM attacks a unit as the Ball lands on its cell, the lab plays the hits after
          await this.gfx.rolled(e, () => physics ? playRollEnd(st, e.object, e, kind, frames / this.speed, this.speed) : st.rollObject(e.object, e.path, frames / this.speed, ball ? 1.5 : 0, S.objects?.[e.object]?.mode === 2));
          if (e.end === 'stay') { const it = objectItem(this.c, S, e.object); if (it) await st.changeObject(it); }
          else st.removeObject(e.object);                          //  detaches the prop at once; the break effect (w18_c) was played by gfx.rolled
          break;
        }
        case 'objectHit': {                                        // the rolling object's hit (move 0x8F, core objectDamage)
          await this.gfx.hit(e);
          if (!e.hit) {
            this.log(`&nbsp;&nbsp;${name(e.target)} is not hurt by the ${this.objName(e.objType)}.`);
            if (st.hud?.ready) st.cellText(e.target, 'miss'); else st.floatText(e.target, 'Miss', '#cbd5e1');
            await sleep(250 / this.speed); break;
          }
          const before = hpOf.get(e.target) ?? 0, left = Math.max(0, before - e.damage); hpOf.set(e.target, left);
          this.stats.get(e.target).taken += Math.min(e.damage, before);
          this.log(`&nbsp;&nbsp;${name(e.target)} is hit by the ${this.objName(e.objType)}: <b>${e.damage}</b> (${left} HP left)${e.effectiveness > 100 ? ' - Super effective!' : e.effectiveness > 0 && e.effectiveness < 100 ? ' - Not very effective' : ''}`);
          const dn = st.damageNumber(e.target, e.damage);
          await st.flash(e.target);
          await st.countHp(e.target, left); await dn; await sleep(100 / this.speed); break;
        }
        case 'objectHeal': {                                       // an object heals a unit (initByte % of max HP)
          await this.gfx.heal(e);
          const to = Math.min(maxOf(e.unit), (hpOf.get(e.unit) ?? 0) + e.amount); hpOf.set(e.unit, to);
          this.log(`&nbsp;&nbsp;${name(e.unit)} recovers ${e.amount} HP from the ${this.objName(e.objType)}.`);
          if (st.hud?.ready) st.cellText(e.unit, 'heal');
          await st.countHp(e.unit, to); await sleep(150 / this.speed); break;
        }
        case 'itemUsed': {                                         // heal popup / cure message; the timed effects (Grace, Block) are silent here [G]
          const inm = this.pack?.itemNames?.[e.item] || `item ${e.item}`;
          const who = e.stolen ? `${name(e.by)} uses ${name(e.unit)}'s` : `${name(e.unit)} uses the`;
          if (e.effect === 'heal' || e.effect === 'full') {
            const to = Math.min(maxOf(e.unit), (hpOf.get(e.unit) ?? 0) + e.amount); hpOf.set(e.unit, to);
            this.log(`&nbsp;&nbsp;${who} <b>${inm}</b>: ${e.amount} HP restored.`);
            if (st.hud?.ready) st.cellText(e.unit, 'heal'); else st.floatText(e.unit, `+${e.amount}`, '#86efac');
            await st.countHp(e.unit, to); await sleep(150 / this.speed);
          } else {
            this.log(`&nbsp;&nbsp;${who} <b>${inm}</b>${e.effect === 'timed' ? ' <span class="dim">(protects for 3 phases)</span>' : ''}.`);
            await sleep(200 / this.speed);
          }
          break;
        }
        case 'itemDestroyed':
          this.log(`&nbsp;&nbsp;${name(e.unit)}'s <b>${this.pack?.itemNames?.[e.item] || `item ${e.item}`}</b> is gone.`); await sleep(150 / this.speed); break;
        case 'graceHeal': {
          const to = Math.min(maxOf(e.unit), (hpOf.get(e.unit) ?? 0) + e.amount); hpOf.set(e.unit, to);
          this.log(`&nbsp;&nbsp;${name(e.unit)} recovers ${e.amount} HP from the ${this.pack?.itemNames?.[e.item] || 'Grace'}.`);
          if (st.hud?.ready) st.cellText(e.unit, 'heal');
          await st.countHp(e.unit, to); await sleep(150 / this.speed); break;
        }
        case 'bannerCaptured': break;                              // the banner gimmick was removed from the game (user decision): nothing is drawn or logged; tolerated if an old core still emits it
        case 'objectChanged': {
          if (e.reason === 'turned') {                             // gimmick 112 : command 0 with 0x33 frames on the wheel, not awaited, while
            this.log(`&nbsp;&nbsp;${this.objName(e.objType)} at (${e.cell.x}, ${e.cell.y}) turns${e.units?.length ? `: ${e.units.map(name).join(', ')}` : ''}.`);
            st.objectCommand(e.object, 0, 0x33);                   // every unit on the 2x2 slides 3 quarter steps (kind 0xF, 15 frames each, all together)
            const ofs = this.c.WHEEL_OFS, cellAt = j => ({ x: e.cell.x + ofs[j % 4][0], y: e.cell.y + ofs[j % 4][1] });
            const at = (e.units || []).map(id => { const v = st.views.get(id); return [id, v ? ofs.findIndex(([dx, dy]) => v.x === e.cell.x + dx && v.y === e.cell.y + dy) : -1]; }).filter(a => a[1] >= 0);
            for (let k = 1; k <= 3; k++) await Promise.all(at.map(([id, j]) => st.actorMove(id, 15, cellAt(j + k), 15 / this.speed)));
            break;
          }
          await this.gfx.changed(e);
          const reason = { burnt: 'burns away', toggled: 'switches', pressed: 'is pressed', rung: 'rings', spent: 'is used up', refilled: 'fills up again', opened: 'opens', sprung: 'springs', released: 'lets go', dug: 'is dug up', triggered: 'is triggered',
            relit: 'flares up again', cracked: 'cracks', broken: 'breaks', refrozen: 'freezes over again', extended: 'extends', retracted: 'retracts' }[e.reason] || 'changes';
          this.log(`&nbsp;&nbsp;${this.objName(e.objType)} at (${e.cell.x}, ${e.cell.y}) ${reason}${e.units?.length ? (e.reason === 'rung' ? `: Attack up for ${e.units.map(name).join(', ')}` : `: ${e.units.map(name).join(', ')}${e.reason === 'sprung' ? ' is caught and cannot act until released' : ''}`) : ''}.`);
          // the stage popup per buffed unit: the unit's reaction pose and effect.bin 0xB3 (the "up" arrow) on its
          // cell, no text . [open] the ROM skips it for every later unit once one is at Atk stage 8; the lab plays it for all
          if (e.reason === 'rung') for (const id of e.units || []) st.fx.puff(id, 0xB3);
          // a retracting Vine part plays animation 1 while still active; the handler clears its active flag after the wait
          const fold = e.reason === 'retracted' && !e.lift;
          const it = objectItem(this.c, S, e.object, { state: e.state, lift: e.lift || fold, reason: e.reason, opened: e.reason === 'opened' });
          if (e.reason === 'toggled') st.syncMapGroups(S.objects);      // a gate: its water material group fades (labs/shared/mapgroups.js)
          const lifting = this.liftCells(e.object, e.lift);      // units on the object's cells rise / sink with the prop
          await Promise.all([it ? st.changeObject(it, e.reason === 'burnt' ? 8000 / 60 : 0) : (st.removeObject(e.object), 0), lifting ? st.setCellLift(lifting.cells, lifting.h100, true) : 0]);
          // a gimmick 91 opened by the gimmick 92: the handler waits for its animation before the next door and the removal
          if (e.reason === 'opened') await sleep(st.objectAnimMs(e.object, 0) / this.speed);
          // vine / bridge: each part's animation is waited for before the next part
          if (e.reason === 'extended' || e.reason === 'retracted') await sleep(st.objectAnimMs(e.object, e.reason === 'extended' ? 0 : 1) / this.speed);
          if (fold) st.removeObject(e.object);
          await sleep(150 / this.speed); break;
        }
        case 'itemChoice': {                                       // the item menu: the held item first (cursor default), then the find
          const nm = it => this.pack?.itemNames?.[it] || `item ${it}`, side = prev.units.find(u => u.id === e.unit)?.side;
          const ask = side !== undefined && this.isHuman(side) && !this.auto?.on;   // Auto battle picks the held item (the menu's default) without asking
          const k = ask ? await this.ui.lower.layer.itemPick([nm(e.held), nm(e.found)], true) : (await sleep(1483 / this.speed), 0), pick = k === 1 ? e.found : e.held;
          this.log(`&nbsp;&nbsp;${name(e.unit)} keeps <b>${nm(pick)}</b> equipped <span class="dim">(item menu)</span>.`);
          if (pick !== e.pick) {
            // another answer: the core re-runs the same action with the picks so far (Action.choices); the events before this menu are the same
            const a = this.actions[this.actions.length - 1], n = events.slice(0, i).filter(x => x.type === 'itemChoice').length;
            const b = { ...a, choices: [...(a.choices || []).slice(0, n), pick] };
            const r = this.c.step(prev, b);
            this.S = r.state; this.actions[this.actions.length - 1] = b;
            events.splice(i + 1, events.length - i - 1, ...r.events.slice(i + 1));
          }
          break;
        }
        case 'treasure': {                                         // hole / Treasure Box; messages 0x64 / 0x65 / 0x6A follow as message events
          await this.gfx.treasure(e);
          const what = e.item < 0 ? `${e.gold} gold` : (this.pack?.itemNames?.[e.item] || `item ${e.item}`);
          this.log(`&nbsp;&nbsp;${name(e.unit)} finds <b>${what}</b>${e.item < 0 ? '' : e.to === 'held' ? ` and holds it${e.swapped !== undefined ? ` <span class="dim">(${this.pack?.itemNames?.[e.swapped] || `item ${e.swapped}`} to the army's items)</span>` : ''}` : ' <span class="dim">(to the team\'s items)</span>'}.`);
          st.floatText(e.unit, e.item < 0 ? `+${e.gold} gold` : what, '#fde68a');
          await sleep(400 / this.speed); break;
        }
        case 'objectStrike': {                                     // gimmick 41; objectHit events follow
          this.log(`&nbsp;&nbsp;${this.objName(e.objType)} strikes ${e.cells.length} cell${e.cells.length === 1 ? '' : 's'}.`);
          await this.gfx.strike(e); break;
        }
        case 'terrainChanged':
          this.log(`&nbsp;&nbsp;<span class="dim">Terrain changes on ${e.cells.length} cell${e.cells.length === 1 ? '' : 's'} (${e.reason}): ${e.cells.slice(0, 4).map(c => `(${c.x}, ${c.y})`).join(' ')}${e.cells.length > 4 ? ' ...' : ''}</span>`);
          // a vault landing of gimmick 108: the 15_00 ceiling group fades out over 60 frames and stays out
          if (e.reason === 'vault') st.groups?.struck(110);
          st.setTerrain(e.cells); break;
        case 'transported': {
          if (e.kind === 'sweep') this.log(`&nbsp;&nbsp;${name(e.unit)} is swept off the gate's cells to (${e.to.x}, ${e.to.y}).`);   // the gate's switch message came before
          else this.log(`&nbsp;&nbsp;${name(e.unit)} is carried by ${this.objName(S.objects?.[e.object]?.type ?? -1)} to (${e.to.x}, ${e.to.y}) <span class="dim">(${e.kind})</span>`);
          await this.gfx.transported(e, () => this.transportEvent(e)); break;
        }
        case 'message': {                                          // battle message window (labs/skirmish/battlemsg.js, I)
          const vars = this.msgVars(e), text = st.msg.plain(e.id, vars);
          this.log(`&nbsp;&nbsp;<i>"${esc(text ?? `message ${e.id}`)}"</i>${e.record !== undefined ? ' <span class="dim">(first time)</span>' : ''}`);
          await st.msg.show(e.id, vars, { auto: true }); break;   // event notice: closes itself (msgwin Auto timing) also in manual mode
        }
        case 'turnStart': this.log(`Turn ${e.turn}: ${sideSpan(e.side)}`, 'turn');
          this.stage.fx?.homeAll();    // phase start: the board code puts every unit back on its cell (setCell)
          await st.msg.show(3, { army: sideLabel(e.side) }, { auto: true }); break;     // the army-turn line in the message window (a separate enemy-turn line exists, not used); the kingdom name is the lab's army colour [G]
        case 'timeUp': this.log(`<b>Time's up!</b>`, 'turn'); break;
        case 'battleEnd':
          this.endReason = e.reason;
          this.log(e.winner < 0 ? '<b>Draw' + (e.reason === 'timeout' ? ' (time-up)' : '') + '.</b>' : `<b>${sideSpan(e.winner)} wins${e.reason === 'timeout' ? ' on timeout' : ''}!</b>`, 'turn'); break;
      }
    }
  }

  /** A unit carried by an object, with the object commands of its prop (all frames -1 = the animation's length). */
  async transportEvent(e) {
    const st = this.stage, S = this.S, sp = this.speed, wait = ms => sleep(ms / sp), objs = S.objects || [];
    if (e.kind === 'passage') {
      // gimmick 68: the unit sinks (kind 8) while the source plays cmd 1 (+ wait); cmd 2 on the source; the instance on the source's
      // record point 0 (not the landing cell) plays cmd 1, then cmd 2 while the unit rises (kind 9) on its landing cell.
      // [open] effect 4 at that point is not drawn; the first-time message follows the carry as a message event [L: in the original it comes between sink and rise]
      const p0 = objs[e.object]?.cells?.[0], di = p0 ? S.map.cells[p0.y * S.map.w + p0.x]?.i : undefined, dst = di ?? null;
      const sink = st.actorMove(e.unit, 8, e.from);
      await wait(st.objectCommand(e.object, 1)); await sink;
      await wait(st.objectCommand(e.object, 2));
      if (dst !== null) await wait(st.objectCommand(dst, 1));
      const rise = st.actorMove(e.unit, 9, e.to);
      if (dst !== null) await wait(st.objectCommand(dst, 2));
      await rise; return;
    }
    if (e.kind === 'crane') {
      // Camera catch: the inactive gimmick 116 (e.object, flag-4 prop) is shown on the unit's cell for its commands 0x0F / 0x10 / 0x11, the 60-tick
      // pan to the destination (not awaited) starts with 0x10; it is not drawn after 0x11
      const it = objectItem(this.c, S, e.object, { lift: true });
      if (it) await st.changeObject({ ...it, x: e.from.x, y: e.from.y });
      await st.craneCarry(e.object, e.unit, e.from, e.to, () => this.gfx.pan(e.to, 60, false));
      if (it) st.removeObject(e.object);
      return;
    }
    if (e.kind === 'ramp') {
      // gimmick 74: cmd 0 on the ramp (not awaited) with the take-off kind 1, then kind 3 to the landing cell
      st.objectCommand(e.object, 0);
      await st.actorMove(e.unit, 1, e.from); await st.actorMove(e.unit, 3, e.to); return;
    }
    if (e.kind === 'roulette') {
      // gimmick 108: the first live gimmick 109 (its w18_d) is moved to the victim's cell and made active; cmd 3 there (+ wait) while the
      // actor is hidden; cmd 4 at the destination while the unit rises (kind 9); cmd 4 clears the box's active flag at its end (hidden)
      const rt = S.data.gimmicks?.types[objs[e.object]?.type], bi = rt ? objs.findIndex(o => o.alive && o.type === rt.linked) : -1;
      const box = bi >= 0 ? objectItem(this.c, S, bi, { lift: true }) : null;
      if (box) await st.changeObject({ ...box, x: e.from.x, y: e.from.y });
      const v = st.views.get(e.unit); if (v) await st.tween(160, t => st._fade(v, 1 - t));
      if (box) await wait(st.objectCommand(bi, 3));
      if (box) st.objectCommand(bi, 4, -1, e.to);
      await st.actorMove(e.unit, 9, e.to); return;
    }
    // gimmick 48 / gimmick 109 step-on teleport: cmd 0 on the stepped object (frames -1, not awaited) before the hop
    if (e.kind === 'teleport') st.objectCommand(e.object, 0);
    await st.transport(e.unit, e.kind, e.from, e.to);
  }

  /** Status change on the board: the game's status effect animation over the unit (effect 0xAB..0xB1 inflict, 0xAA cure [L]), then the unit's icon / idle follow. */
  async statusFx(id, status, effect, count = 0) {
    const st = this.stage;
    const done = await st.fx.puff(id, effect);
    st.setStatus(id, status, count);
    await sleep((done ? 100 : 350) / this.speed);
  }

  /** One ability event: the log line (blocked hits are logged by the damaged event that carries the ability's name) and the HP / status changes it implies. */
  /** One ROM-font message line starting with a unit's name in the message window's Pokemon blue: `rest` follows the name (battlemsg.js COL.unit). */
  async sayUnit(id, rest) {
    const pname = this.names.get(id)?.name ?? '?';
    await this.ui.docks?.say([[{ text: pname, col: ['#345df7', '#c7d7e7'] }, { text: rest, col: ['#3c3c3c', '#dfd7d7'] }]]);
  }
  /** Warrior passive that acted (core event `passive`: Scavenger heal, Steady block). ROM-font message: "<Pokemon>'s <warrior>'s <Passive> ..." in the same window as the other effect messages. */
  async passiveEvent(e, hpOf, hpTo, maxOf) {
    const u = this.S.units.find(x => x.id === e.unit), pn = this.c.passiveName(e.passive), nm = this.uname(e.unit);
    if (e.effect === 'heal') {
      const to = Math.min(maxOf(e.unit), (hpOf.get(e.unit) ?? 0) + (e.amount ?? 0));
      this.log(`&nbsp;&nbsp;${nm}'s <b>${esc(pn)}</b> restores ${e.amount} HP.`);
      await hpTo(e.unit, to); await this.sayUnit(e.unit, `'s ${pn} restored its HP!`);
    } else if (e.effect === 'block') {
      this.log(`&nbsp;&nbsp;${nm}'s <b>${esc(pn)}</b> blocks ${(STATUS_NAMES[e.status] || 'the ailment').toLowerCase()}.`);
      if (this.stage.hud?.ready) this.stage.cellText(e.unit, 'noeffect'); else this.stage.floatText(e.unit, 'No effect', '#9aa4b2');
      await this.sayUnit(e.unit, `'s ${pn} blocked the ailment!`);
    }
  }
  async abilityEvent(e, events, i, hpOf, hpTo, maxOf) {
    const st = this.stage, nm = id => this.uname(id), a = this.ab(e.ability), t = e.target;
    if (['absorb', 'immune', 'perception', 'dodge'].includes(e.effect)) return;
    const why = { solidRock: 'weakens the hit', thickFat: 'weakens the hit', unaware: 'ignores stat changes', ability68: 'weakens the hit', sturdy: 'hangs on with 1 HP',
      armor: 'shrugs off the extra strikes', shackle: `shackles ${t != null ? nm(t) : ''}`, dodgeDebuff: `lowers ${t != null ? nm(t) : ''}'s Def and Spd`,
      oneShot: 'takes effect', moxie: 'raises its Attack', conqueror: `raises its power (${e.amount})`, celebrate: 'lets it act again', flinch: `makes ${t != null ? nm(t) : ''} flinch`,
      sequence: `chains the attack (${e.amount})`, aura: `affects ${t != null ? nm(t) : ''}`, strikes: `strikes ${e.amount} times` }[e.effect];
    if (why) { this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} ${why}.`); await sleep(160 / this.speed); return; }
    switch (e.effect) {
      case 'heal': {
        const id = t ?? e.unit, to = Math.min(maxOf(id), (hpOf.get(id) ?? 0) + (e.amount || 0));
        this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} restores ${e.amount} HP${t != null && t !== e.unit ? ` to ${nm(t)}` : ''}.`);
        if (st.hud?.ready) st.cellText(id, 'heal');
        await hpTo(id, to); await sleep(150 / this.speed); break;
      }
      case 'retaliate': case 'drain': {
        const to = Math.max(0, (hpOf.get(t) ?? 0) - (e.amount || 0));
        this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} ${e.effect === 'drain' ? 'drains' : 'hurts'} ${nm(t)} for ${e.amount}.`);
        await st.statusFlash(t); await hpTo(t, to); break;
      }
      case 'status':
        this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} inflicts ${STATUS_NAMES[e.amount].toLowerCase()} on ${nm(t)}.`);
        await this.statusFx(t, e.amount, statusEffectId(e.amount)); break;
      case 'statusBlocked':
        this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} blocks ${STATUS_NAMES[e.amount].toLowerCase()}.`); await sleep(200 / this.speed); break;
      case 'sleepSong':
        this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} puts ${nm(t)} to sleep.`); await this.statusFx(t, 2, statusEffectId(2)); break;
      case 'cure':
        this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} cures ${nm(t)}.`); await this.statusFx(t, 0, CURE_EFFECT); break;
      default: this.log(`&nbsp;&nbsp;${nm(e.unit)}'s ${a} (${e.effect}).`);
    }
  }

  /** The beat before the attack animation: option bit set -> nothing and a 45 frame wait; a super-effective hit -> the cut-in
   *  (it carries the same "<Pokemon>! <Move>!" text); otherwise the plain bubble (labs/skirmish/banner.js). The original shows neither for an
   *  attacker without a warlord (same skip path); Skirmish has none, so by default the bubble / cut-in (Pokemon strip only) play
   *  anyway [adaptation,]; the Settings option 'Original: no bubble without a warlord' (cutin.needWarlord) replicates the skip. */
  /** Cells the warlord figure must not stand on (warlordfig.js spotFor): every unit this attack hits, the attack's target cell, the cell in front of the attacker and a lunge landing. */
  figureAvoid(e, events, i0, i1) {
    const out = [], st = this.stage, cellOf = id => { const w = st.views.get(id); return w ? { x: w.x, y: w.y } : (() => { const t = this.S.units.find(y => y.id === id); return t && { x: t.x, y: t.y }; })(); }, u = cellOf(e.unit), at = (events.slice(i0 + 1, i1 < 0 ? undefined : i1) || []);
    for (const x of at) { const t = x.unit != null && x.unit !== e.unit ? cellOf(x.unit) : null; if (t) out.push(t); }
    if (e.target) out.push(e.target); if (e.land) out.push(e.land);
    if (u && e.dir != null) { const d = [[0, -1], [1, 0], [0, 1], [-1, 0]][e.dir & 3]; out.push({ x: u.x + d[0], y: u.y + d[1] }); }
    return out;
  }
  async moveBeat(e, events) {
    const st = this.stage, u = this.S.units.find(x => x.id === e.unit), name = this.names.get(e.unit).name, mv = this.S.data.moves[e.move];
    const fx = flashFx();   // Battle cut-ins (design choice, not ROM): off = the ROM flag's behaviour (no bubble, no cut-in, 45 frame wait); bubble = the plain bubble only
    if (fx === 'off' || st.cutin.suppress || (st.cutin.needWarlord && !(u?.warlord >= 0))) { await st.tween(45 / 60 * 1000, () => {}); return; }
    // every hit of this attack counts (ctx+0x68d4); the core has no counter-attacks, so "the attacker's own turn" always holds
    const i0 = events.indexOf(e), i1 = events.findIndex((x, i) => i > i0 && x.type === 'attacked');
    const se = events.slice(i0 + 1, i1 < 0 ? undefined : i1).some(x => x.type === 'damaged' && x.unit === e.unit && x.hit && x.effectiveness > 100);
    if (fx === 'full' && se && u && await st.cutin.load()) {
      const rec = this.pokemon[u.species].index - 1;
      const type = st.cutin.data.cut.move_type[rec] ?? mv.type;
      if (await st.cutin.play({ species: rec, warlord: u.warlord >= 0 && this.book?.artId ? this.book.artId(u.warlord) : u.warlord ?? -1, type, name, move: mv.name })) return;
    }
    // warlord figure (labs/skirmish/warlordfig.js): slides in beside the attacker, the bubble hangs on it, both go together
    const wf = st.warfig, wid = u ? wf.portraitOf(u, this.book) : -1, own = (st.views.get(e.unit)?.army ?? 1) === 0;
    if (fx === 'full' && u && wf.enabled && wid >= 0 && await wf.enter(u, wid, own, this.figureAvoid(e, events, i0, i1))) {
      try { await st.banner.show(name, mv.name, () => wf.anchor()); } finally { wf.exit(); }
      return;
    }
    await st.banner.show(name, mv.name);
  }

  /** The walk route of a move: the core's own search (reachPath, the same expansion as reachableCells: move limit, ice rule, enemy blocking, Ghost / flyer passing).
   *  Falls back to a straight hop when the destination is not reachable from `s` (e.g. the state differs from the one the move was made in). */
  findPath(s, unitId, from, to, ice) {
    if (ice) {   // ice slide: the walk to the chosen ice cell, then straight on to the slide's final cell
      const walk = this.c.reachPath(s, unitId, ice) || [from, ice], dx = Math.sign(to.x - ice.x), dy = Math.sign(to.y - ice.y);
      for (let x = ice.x + dx, y = ice.y + dy; ; x += dx, y += dy) { walk.push({ x, y }); if (x === to.x && y === to.y) break; }
      return walk;
    }
    const p = this.c.reachPath(s, unitId, to);
    return p && p.length >= 2 ? p : [from, to];   // never a 0/1-cell path: a one-tile move still walks its 200 ms cell
  }

  // ---------- turn flow ----------
  afterAction() {
    if (this.dead) return;
    const S = this.S;
    if (S.over) { if (this.endQueued) return; this.endQueued = true; Speed.set(1); this.select(null); this.hud(); setTimeout(() => { if (this.dead) return; this.summaryReady = true; this.auto?.endBattle(); this.onEnd && this.onEnd(this); this.hud(); }, 700 / this.speed); return; }
    this.refreshSelection();
    if (!this.isHuman(S.side)) { this.runAI(); return; }
    if (S.units.filter(u => u.side === S.side).every(u => !this.canAct(u))) {     // all done (or unable to act): end the turn
      this.log('<span class="dim">All units have acted.</span>');
      setTimeout(() => !this.dead && !this.busy && !this.S.over && this.isHuman(this.S.side) && this.endTurn(), 450 / this.speed);
    }
  }
  /** Space / End turn button: asks first when some of your units have not acted. */
  requestEndTurn() {
    if (this.busy || this.S.over || !this.isHuman(this.S.side) || this.ui.confirmOpen) return;
    const idle = this.S.units.filter(u => u.side === this.S.side && this.canAct(u));
    if (idle.length) this.ui.confirmEnd(idle, () => this.endTurn());
    else this.endTurn();
  }
  endTurn() {
    if (this.busy || this.S.over || !this.isHuman(this.S.side)) return;
    this.select(null); this.act({ type: 'endTurn' });
  }
  /** End-of-battle numbers for the summary screen. */
  summary() {
    const S = this.S, alive = new Map(S.units.map(u => [u.id, u]));
    const units = this.setup.units.map(su => {
      const st = this.stats.get(su.id), u = alive.get(su.id), sp = S.data.species[su.species];
      return { id: su.id, side: su.side, species: su.species, name: this.names.get(su.id)?.name ?? sp.name, dmg: st.dmg, kos: st.kos, taken: st.taken, alive: !!u, hp: u ? u.hp : 0, maxHp: this.maxHp.get(su.id) };
    });
    const sides = this.sides.map(side => {
      const mine = units.filter(u => u.side === side);
      return { side, who: this.ui.who(side), total: mine.length, alive: mine.filter(u => u.alive).length,
        kos: mine.reduce((a, u) => a + u.kos, 0), damage: mine.reduce((a, u) => a + u.dmg, 0) };
    });
    const pool = S.winner >= 0 ? units.filter(u => u.side === S.winner) : units;      // MVP comes from the winning army
    const best = pool.slice().sort((a, b) => b.dmg - a.dmg || b.kos - a.kos || (b.hp / b.maxHp) - (a.hp / a.maxHp) || a.id - b.id)[0];
    return { winner: S.winner, turns: S.rules.turnLimit - this.c.turnsLeft(S), timeout: this.endReason === 'timeout', sides, units, mvp: best && best.dmg > 0 ? best.id : null };
  }
  async runAI() {
    if (this.aiRunning) return; this.aiRunning = true;
    try {
      while (!this.dead && !this.S.over && !this.isHuman(this.S.side)) {
        const acts = this.c.chooseActions(this.S, this.S.side, this.aiRng);
        for (const a of acts) {
          await sleep(400 / this.speed);
          if (this.dead) return;
          if (this.isHuman(this.S.side)) break;                 // Auto turned off: control returns here
          await this.act(a);
          if (this.S.over || this.isHuman(this.S.side)) break;
        }
      }
    } finally { this.aiRunning = false; }
  }

  // ---------- selection & marks ----------
  unitAtCell(c) { return c && this.S.units.find(u => u.x === c.x && u.y === c.y); }
  select(id) { this.sel = id; this.insp = null; this.hotOpt = null; this.moveSlot = null; this.refreshSelection(); }
  /** Enemy (or already-acted) unit picked for inspection on your turn: the original offers only Info / Back for it, no range tiles [C];
   *  a second click on it opens the Info screen (the original's Info button). */
  inspect(id) { this.select(null); this.insp = id; this.showThreat(id); this.hud(); }
  /** Lab addition (not in the ROM; setting 'Show enemy range when selecting an enemy', default on): the inspected unit's move tiles (reach look) and the tiles its move can hit
   *  from any of them (red marks), from the core's threatRange on the current board. Cleared by select() / refreshSelection() and when Info opens. */
  showThreat(id) {
    const st = this.stage, u = this.S.units.find(x => x.id === id);
    if (!u || !st.opts.enemyRange || !this.c.threatRange) return;
    const t = this.c.threatRange(this.S, id), mv = new Set(t.move.map(c => c.x + ',' + c.y));
    st.setReach(t.move); st.setMarks('atk', t.attack.filter(c => !mv.has(c.x + ',' + c.y)), 0xff3030, 0.4, 0.075);
  }
  refreshSelection() {
    const S = this.S, st = this.stage;
    let u = this.sel != null ? S.units.find(x => x.id === this.sel) : null;
    if (u && (!this.canAct(u) || u.side !== S.side || S.over || !this.isHuman(S.side))) { u = null; this.sel = null; }
    this.reach = []; this.opts = []; this.slots = null;
    if (!u) {
      st.setPathPreview(null); st.setSelected(null); st.setReach([]); st.setMarks('atk', []); st.setMarks('atkHot', []);
      this.hotOpt = null; this.hud(); return;
    }
    st.setSelected(u);
    const pm = this.pendingMove(u);   // DESIGN priority: the extra move range (cost <= afterMove), nothing to attack with
    this.reach = pm ? this.c.afterMoveCells(S, u).filter(c => c.x !== u.x || c.y !== u.y) : u.hasMoved ? [] : this.c.reachableCells(S, u.id).filter(c => c.x !== u.x || c.y !== u.y);
    if (pm) { this.moveSlot = null; const h = st.hud; if (h) { h.menuMode = 'main'; h.moveUi?.hide(); h.menuKey = ''; } }
    if (this.levels) {   // LEVELS (slice E2): the four slots from core.moveOptions; the aiming options (opts) are those of the move chosen with Use (moveSlot), none before
      this.slots = slotStates(this.c, this.pack, S, u, tipWaza());
      const ms = this.moveSlot != null ? this.slots[this.moveSlot] : null; this.opts = ms?.ok ? ms.attacks : [];
    } else this.opts = pm ? [] : this.c.attackTargets(S, u.id);
    st.setReach(this.reach);
    // the original shows only the hovered option's range (setHot); the faint all-options tint is the Lab aid 'All attack cells'
    st.setMarks('atk', st.opts.atkTint ? this.opts.flatMap(o => o.cells) : [], 0xffd400, 0.14, 0.075);
    this.hotOpt = null; this.stage.setMarks('atkHot', [], 0xffd400, 0.7, 0.08);
    this.updatePathPreview(st.hoverCell);
    this.hud();
  }
  setHot(opt) {
    if (this.hotOpt === opt) return;
    this.hotOpt = opt;
    this.stage.setMarks('atkHot', opt ? opt.cells : [], 0xffd400, 0.7, 0.08);
    this.ui.renderPreview();
    [...($('opts')?.children ?? [])].forEach((b, i) => b.classList.toggle('hot', !!opt && this.opts[i] === opt));
  }
  speciesOf(u) { return this.S.data.species[u.species]; }
  // ---------- pointer ----------
  optForTarget(c) {
    let best = null;
    for (const o of this.opts) {
      if (!(o.enemies || o.targets).some(tid => { const t = this.S.units.find(x => x.id === tid); return !!t && t.x === c.x && t.y === c.y; })) continue;
      if (!best || o.targets.length > best.targets.length) best = o;
    }
    return best;
  }
  /** The option that hits a targetable gimmick object standing on cell `c` (an area holding only such an object is selectable: AttackOption.objects). */
  optForObjectCell(c) {
    const ob = this.c.objectAt(this.S, c.x, c.y), i = ob ? this.S.objects.indexOf(ob) : -1;
    return i < 0 ? null : this.opts.find(o => o.objects?.includes(i)) || null;
  }
  /** Attack action aimed at a primary target: the unit under `c` when the option hits it, else the option's first target. The
   *  attacker turns to it (an area move centred on the user has no direction of its own). */
  attackAction(unit, o, c) {
    const S = this.S, hit = (o.enemies?.length ? o.enemies : o.targets).map(id => S.units.find(x => x.id === id)).filter(Boolean);
    const t = (c && hit.find(x => x.x === c.x && x.y === c.y)) || hit[0];
    const act = t ? { type: 'attack', unit, dir: o.dir, target: { x: t.x, y: t.y } } : { type: 'attack', unit, dir: o.dir };
    if (this.levels && this.moveSlot != null) act.moveSlot = this.moveSlot;   // LEVELS: the move chosen in the slots (core Action.moveSlot)
    return act;
  }
  onClick(c) {
    if (this.busy || this.dead || this.S.over || !this.isHuman(this.S.side)) return;
    if (!c) { this.select(null); return; }
    const S = this.S, u = this.sel != null ? S.units.find(x => x.id === this.sel) : null;
    const at = this.unitAtCell(c);
    if (u) {
      if (at && at.id === u.id && this.levels && this.ui?.docks?.cmd?.castLatched(u)) return;   // a latched self move: its yellow own cell casts it
      const o = (at && at.side !== u.side ? this.optForTarget(c) : null) || (!at ? this.optForObjectCell(c) : null);
      if (o) return void this.act(this.attackAction(u.id, o, c));
      if (this.stage.hud?.menuMode === 'target' && !at) return;   // aiming (after Fight): the direction arrows choose; a tile click never moves (move and attack were ambiguous on one tile)
      if (this.reach.some(r => r.x === c.x && r.y === c.y)) return void this.act({ type: 'move', unit: u.id, to: { x: c.x, y: c.y } });
      if (at && at.id === u.id) return;
    }
    if (at && at.side === S.side && this.canAct(at)) return void this.select(at.id);
    if (at && at.hp > 0) { if (this.insp !== at.id) this.inspect(at.id); return; }   // a second click does not open Info (Menu / I / plate rows do)
    this.select(null);
  }
  /** Planned path + ghost while a unit is selected, has not moved and the pointer is over a tile it can reach (the original's destination picker). */
  updatePathPreview(c) {
    const u = this.sel != null ? this.S.units.find(x => x.id === this.sel) : null;
    if (!u || !c || this.busy || this.dead || u.hasMoved || !this.reach.some(r => r.x === c.x && r.y === c.y)) { this.stage.setPathPreview(null); return; }
    this.stage.setPathPreview(u.id, this.findPath(this.S, u.id, { x: u.x, y: u.y }, c));
  }
  onHover(c, e) {
    if (this.dead) return;
    if (this.stage.hud?.menuMode === 'target' && !this.busy) { this.stage.setPathPreview(null); return; }   // aiming: only the direction arrows (dirarrows.js) and keys choose the direction; board hover does not touch it
    this.updatePathPreview(c);
    if (!this.busy) { const th = c && this.stage.cellfx?.tipHtml(c.x, c.y); this.tip(th || null, th ? e : null); }   // layers on the hovered cell (cellfx.js): kind, owner, rounds left, rule
    const at = this.unitAtCell(c), u = this.sel != null ? this.S.units.find(x => x.id === this.sel) : null;
    this.setHover(at ? at.id : null);
    let hot = null;
    if (u && at && at.side !== u.side && !this.busy) hot = this.optForTarget(c);
    else if (u && c && !at && !this.busy) hot = this.optForObjectCell(c);
    if (!this.busy && this.opts.length && this.hotOpt !== hot && !$('opts')?.matches(':hover')) this.setHot(hot);
  }
  tip(html, e) {
    const t = $('tip');
    if (!html || !e) { t.style.display = 'none'; return; }
    t.innerHTML = html; t.style.display = 'block';
    t.style.left = Math.min(innerWidth - 270, e.clientX + 14) + 'px'; t.style.top = (e.clientY + 14) + 'px';
  }

  replayJson() {
    return {
      version: 1, placeholderStats: !!this.pack.placeholder, map: this.mapEntry.id, mode: this.mode, seed: this.seed,
      rules: this.setup.rules,
      units: this.setup.units.map(u => ({ id: u.id, side: u.side, pokemon: this.pokemon[u.species].index, species: u.species,
        x: u.x, y: u.y, dir: u.dir })),
      actions: this.actions,
    };
  }
}
