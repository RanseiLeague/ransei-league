// Cell effect layers on the Skirmish board: the Cell Effects Lab's renderer (labs/cells/render.js: floor fill, ground stamps, edge ring, corner icons with owner rim,
// patterns, creation / trigger / removal animation) driven by the battle's own cellLayer* events. ROM art only (prop sheets of tools/gimmicks.py) or labelled code shapes; unit sprites are never touched.
// The engine is authoritative: this class keeps a per-cell copy of the layers for drawing, updated by the events and re-synced from the state after every action (rounds left).
import { reduceMotion } from '../shared/settingsdef.js';
import { CellFxView } from '../cells/render.js';
import { KINDS, KIND } from '../cells/catalog.js';

const SIDE_NAME = ['blue', 'red', 'yellow', 'purple'];
const pref = (k, d) => { try { return localStorage.getItem('cellfx.' + k) ?? d; } catch { return d; } };
/** Wording of the board messages (our own English, [G] not extracted from the game). */
export const CELL_MSG = {
  spikes: { add: 'Spikes were scattered around the foes!', hurt: n => `${n} was hurt by the Spikes!`, gone: 'The Spikes disappeared.' },
  stealth_rock: { add: 'Pointed stones float in the air around the foes!', hurt: n => `Pointed stones dug into ${n}!`, gone: 'The pointed stones disappeared.' },
  toxic_spikes: { add: 'Poison spikes were scattered around the foes!', absorb: n => `${n} absorbed the poison spikes!`, gone: 'The poison spikes disappeared.' },
  sticky_web: { add: 'A sticky web spreads out around the foes!', gone: 'The sticky web disappeared.' },
  fire_pool: { add: 'A sea of fire covers the ground!', hurt: n => `${n} is hurt by the sea of fire!`, gone: 'The sea of fire died down.' },
  poison_pool: { add: 'Poison pools on the ground!', gone: 'The toxic pool dried up.' },
  sun_field: { add: 'The sunlight turned harsh here!', gone: 'The harsh sunlight faded here.' },
  rain_field: { add: 'Rain began to fall here!', gone: 'The rain stopped here.' },
  sand_field: { add: 'A sandstorm brewed here!', hurt: n => `${n} is buffeted by the sandstorm!`, gone: 'The sandstorm subsided here.' },
  hail_field: { add: 'Hail started to fall here!', hurt: n => `${n} is pelted by hail!`, gone: 'The hail stopped here.' },
  electric_terrain: { add: 'Electricity ran across the ground!', gone: 'The electricity disappeared.' },
  grassy_terrain: { add: 'Grass grew thick across the ground!', heal: n => `${n} was healed by the grass!`, gone: 'The grass withered away.' },
  misty_terrain: { add: 'Mist swirled around the area!', gone: 'The mist cleared.' },
  psychic_terrain: { add: 'The ground became strange!', gone: 'The strange feeling faded.' },
  mud_sport: { add: 'Mud covered the area!', gone: 'The mud dried up.' },
  water_sport: { add: 'Water soaked the area!', gone: 'The water dried up.' },
  gravity_field: { add: 'Gravity intensified here!', gone: 'The gravity returned to normal.' },
};

export class CellFx {
  constructor(stage) { this.stage = stage; this.view = null; this.stacks = new Map(); this.pending = []; }
  /** The map (and its GridModel) changed: drop every layer and build a fresh view. */
  setMap() {
    this.dispose();
    const st = this.stage; if (!st.model) return;
    this.view = new CellFxView({ scene: st.scene, model: st.model, root: st.root, look: st.look, has: (x, y, kind) => (this.stacks.get(y * st.model.w + x) || []).some(l => l.kind === kind) });
    this.view.set(this.options());
    this.view.loadSheets(KINDS).catch(() => {});
  }
  options() {
    const reduce = reduceMotion() || pref('reduce', '') === '1' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    return { patterns: pref('cb', '') === '1' ? 'strong' : pref('patterns', 'subtle'), reduceMotion: reduce, speed: this.stage.timeScale || 1 };
  }
  setOption(name, v) { try { localStorage.setItem('cellfx.' + name, v); } catch { /* optional */ } this.view?.set(this.options()); }
  dispose() { if (this.view) { this.view.dispose(); this.view = null; } this.stacks.clear(); }
  get count() { let n = 0; for (const l of this.stacks.values()) n += l.length; return n; }
  layersAt(x, y) { return this.stacks.get(y * (this.stage.model?.w || 1) + x) || []; }
  _layer(e, prev) { return { id: e.layerId, kind: e.kind, side: e.side, level: e.level, turnsLeft: e.turns, ...(prev ? { born: prev.born } : {}) }; }
  _push(x, y, opts) { const k = y * this.stage.model.w + x; this.view?.setCell(x, y, (this.stacks.get(k) || []).map(l => ({ ...l })), opts); }
  /** One engine event -> board state + animation; `origin` = the caster cell (ripple delay = distance x 70 ms). Returns the message hint for the caller. */
  apply(e, origin) {
    const m = this.stage.model; if (!m || !this.view) return null;
    if (e.type === 'cellLayerAdded') {
      const k = e.cell.y * m.w + e.cell.x, list = (this.stacks.get(k) || []).slice(), i = list.findIndex(l => l.id === e.layerId);
      const lay = this._layer(e, i >= 0 ? list[i] : null);
      if (i >= 0) list[i] = lay; else list.push(lay);
      this.stacks.set(k, list);
      const d = origin ? Math.abs(e.cell.x - origin.x) + Math.abs(e.cell.y - origin.y) : 0, scale = this.stage.timeScale || 1;
      this._push(e.cell.x, e.cell.y, { delay: d * 70 / scale });
      if (e.cause === 'stacked' || e.cause === 'refreshed') this.view.flash(e.cell.x, e.cell.y, e.layerId, d * 70 / scale);
    } else if (e.type === 'cellLayerRemoved') {
      const k = e.cell.y * m.w + e.cell.x, list = (this.stacks.get(k) || []).filter(l => l.id !== e.layerId);
      if (list.length) this.stacks.set(k, list); else this.stacks.delete(k);
      this._push(e.cell.x, e.cell.y, { reason: e.reason === 'cleared' ? 'cleared' : 'expired' });
    } else if (e.type === 'cellLayerTriggered') {
      this.view.flash(e.cell.x, e.cell.y, e.layerId);
      const r = e.result || {}, c = KIND[e.kind]?.color || '#fff';
      if (r.damage) this.view.float(e.cell.x, e.cell.y, `-${r.damage}`, c);
      else if (r.heal) this.view.float(e.cell.x, e.cell.y, `+${r.heal}`, '#7dff9a');
      else if (r.stat) this.view.float(e.cell.x, e.cell.y, `${r.stat === 'spe' ? 'Speed' : r.stat} ${r.stages}`, c);
    }
    return null;
  }
  /** After an action: rounds left (and levels) of every layer from the state, so badges count down. Cells the events did not touch are created too (a replayed / loaded state). */
  sync(S) {
    const m = this.stage.model; if (!m || !this.view) return;
    const want = new Map();
    for (const [k, list] of Object.entries(S.cellFx || {})) want.set(+k, list);
    for (const k of new Set([...this.stacks.keys(), ...want.keys()])) {
      const w = want.get(k) || [], have = this.stacks.get(k) || [], x = k % m.w, y = Math.floor(k / m.w);
      const sig = l => l.id + ':' + l.level + ':' + (l.turnsLeft ?? l.turns), a = have.map(sig).join(), b = w.map(l => sig({ ...l, turnsLeft: l.turns })).join();
      if (a === b) continue;
      if (w.length) this.stacks.set(k, w.map(l => ({ id: l.id, kind: l.kind, side: l.side, level: l.level, turnsLeft: l.turns }))); else this.stacks.delete(k);
      this._push(x, y, { reason: 'expired' });
    }
  }
  update(now) { this.view?.update(now, this.stage.camera); }
  /** Hover tooltip lines of a cell (HTML), '' when it holds nothing. */
  tipHtml(x, y) {
    const L = this.layersAt(x, y); if (!L.length) return '';
    return L.map(l => { const k = KIND[l.kind], left = l.turnsLeft >= 9000 ? '' : `${l.turnsLeft} round${l.turnsLeft === 1 ? '' : 's'} left`;
      return `<div><b style="color:${k.color}">${k.name}</b>${l.level > 1 ? ' ' + '\u25CF'.repeat(l.level) : ''} <span class="dim">(${SIDE_NAME[l.side % 4]}${left ? ', ' + left : ''})</span><div class="dim">${k.rule}</div></div>`; }).join('');
  }
}
