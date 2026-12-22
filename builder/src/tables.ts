// Game-data tables: Reads data/*.dat records with the
// layouts in tabledefs.ts (generated: layouts and label maps, no ROM data) and ARM9 / overlay 2 for rules.json.
// Output paths mirror _out/data/decoded/<Name>.json as tables/<Name>.json, plus tables/rules.json.
import { jsonBytes } from './json.ts';
import { link } from './nitrofs.ts';
import { parseBmd0, parsePac } from './nitro.ts';
import { ARM9_BASE, buildRules, loadArm } from './rules.ts';
import type { Arm } from './rules.ts';
import { ITEM_KIND, RANKUP_COND, SAIHAI_EFFECT, TABLES, TERRAIN, TERRAIN_EXTRA_LABEL, TERRAIN_TYPE_LABEL, TYPES, TYPE_NONE, WAZA_EFFECT } from './tabledefs.ts';
import type { TableDef } from './tabledefs.ts';
import { u32, s32 } from './bytes.ts';
import type { BuildContext, PackFile } from './types.ts';

type Rec = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any

const latin1 = (b: Uint8Array): string => { let s = ''; for (const c of b) s += String.fromCharCode(c); return s; };
/** A fixed-length name field: latin-1 plus the game's two-byte macron glyphs 0x84 0x90 / 0x84 0x81. */
export const gameText = (b: Uint8Array): string => latin1(b).split('\x84\x90').join('ō').split('\x84\x81').join('ū');
export const cstr = (b: Uint8Array): Uint8Array => { const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };

function bits(rec: Uint8Array, off: number, lo: number, w: number): number {
  let v = 0;
  for (let i = 3; i >= 0; i--) v = v * 256 + (off + i < rec.length ? rec[off + i] : 0);
  return Math.floor(v / 2 ** lo) % 2 ** w;
}

function decodeRecord(t: TableDef, rec: Uint8Array, idx: number): Rec {
  const d: Rec = { index: idx };
  if (t.name) {
    const raw = cstr(rec.subarray(t.name[0], t.name[1]));
    d.name = t.encoding && t.encoding !== 'latin1' ? new TextDecoder(t.encoding.replace('_', '-')).decode(raw) : gameText(raw);
  }
  for (const [name, off, lo, w] of t.fields) {
    if (off + Math.floor((lo + w + 7) / 8) > rec.length) continue;
    d[name] = bits(rec, off, lo, w);
  }
  return d;
}

export function loadTable(ctx: BuildContext, key: string): Rec[] {
  const t = TABLES[key];
  const data = ctx.get('data/' + t.file);
  const n = Math.floor(data.length / t.size);
  return Array.from({ length: n }, (_, k) => decodeRecord(t, data.subarray(k * t.size, (k + 1) * t.size), k));
}

const powerStars = (p: number): number => (p >= 0x33 ? 5 : p >= 0x29 ? 4 : p >= 0x1f ? 3 : p >= 0x15 ? 2 : p >= 1 ? 1 : 0);

const TYPE_FLYING = 9, TYPE_WATER = 2, TYPE_FIRE = 1, TYPE_ELECTRIC = 3, TYPE_GHOST = 13;
const AB_LEVITATE = 0, AB_51 = 51, AB_2 = 2, AB_SKATER = 3, AB_MOUNTAINEER = 1;

function postMovement(p: Rec): void {
  const tids = [p.type1, ...(p.type2 !== TYPE_NONE ? [p.type2] : [])];
  const abil = [p.ability1, p.ability2, p.ability3].filter((a) => a !== 511);
  p.can_fly = tids.includes(TYPE_FLYING);
  p.levitate_any = abil.includes(AB_LEVITATE);
  p.levitate_default = p.ability1 === AB_LEVITATE;
  p.hover = p.model_flag === 2 && (p.can_fly || p.levitate_default);
  p.bob_state = p.model_flag === 2 ? (p.hover ? 0 : 3) : p.model_flag === 0 ? 1 : 2;
  p.can_swim = tids.includes(TYPE_WATER);
  p.can_lava = tids.includes(TYPE_FIRE) || abil.includes(AB_51);
  p.can_electric_floor = tids.includes(TYPE_ELECTRIC);
  p.passes_hazards = p.can_fly || p.levitate_any;
  p.ability2_any = abil.includes(AB_2);
  p.skater_any = abil.includes(AB_SKATER);
  p.mountaineer_any = abil.includes(AB_MOUNTAINEER);
  p.ghost = tids.includes(TYPE_GHOST);
}

function post(out: Record<string, Rec[]>): void {
  const wz = out.Waza.map((r) => r.name), tk = out.Tokusei.map((r) => r.name);
  for (const m of out.Map) m.treasure = Array.from({ length: 10 }, (_, k) => m['treasure' + k]);
  for (const p of out.Pokemon) {
    p.types = [TYPES[p.type1], ...(p.type2 !== TYPE_NONE && p.type2 < TYPES.length ? [TYPES[p.type2]] : [])];
    p.type_ids = [p.type1, ...(p.type2 !== TYPE_NONE ? [p.type2] : [])];
    p.move_name = p.move < wz.length ? wz[p.move] : null;
    p.abilities = [p.ability1, p.ability2, p.ability3].filter((a) => a !== 511).map((a) => (a < tk.length ? tk[a] : null));
    p.dummy = p.index >= 200;
    postMovement(p);
  }
  for (const w of out.Waza) {
    w.type_name = w.type < TYPES.length ? TYPES[w.type] : null;
    const effs: Rec[] = [];
    for (const k of ['a', 'b']) {
      const i = w['effect_' + k + '_id'], c = w['effect_' + k + '_chance'];
      if (i !== 64) effs.push({ id: i, name: WAZA_EFFECT[String(i)] ?? null, chance: c });
    }
    w.effect = effs;
    w.range_id = w.range;
    w.power_stars = powerStars(w.power);
    w.dummy = w.name.startsWith('dummy');
  }
  for (const it of out.Item) it.price_gold = it.price * 100;
  for (const b of out.Building) b.neighbors = Array.from({ length: 8 }, (_, i) => b['nbr' + i]).filter((n) => n !== 119);
}

function postWarlords(out: Record<string, Rec[]>, ctx: BuildContext): void {
  const raw = ctx.get('data/BaseBushou.dat');
  const names: string[] = [];
  for (let k = 0; k < 210; k++) names.push(gameText(cstr(raw.subarray(5040 + 12 * k, 5040 + 12 * k + 11))));
  const ms = ctx.has('data/BaseBushouMaxSyncTable.dat') ? ctx.get('data/BaseBushouMaxSyncTable.dat') : null;
  const pk = out.Pokemon, sa = out.Saihai, recs = out.BaseBushou;
  const spn = (v: number): string | null => (v < 200 ? pk[v].name : null);
  for (const r of recs) r.dummy = r.index >= 252;
  const wl: Rec[] = [];
  for (const r of recs.slice(0, 252)) {
    const nm = r.name_id < 210 ? names[r.name_id] : null;
    const tids = [r.type1, ...(r.type2 !== TYPE_NONE ? [r.type2] : [])];
    const sk = r.saihai < 73 ? sa[r.saihai] : null;
    const conds: Rec[] = [];
    ([[r.cond0_sp0, r.cond0_sp1], [r.cond1_sp0, r.cond1_sp1]] as number[][]).forEach(([a, b], c) => {
      const code = r['cond' + c];
      if (code !== 13) {
        const sp = [a, b].filter((x) => x !== 511);
        conds.push({ code, species: sp, species_names: sp.map(spn) });
      }
    });
    const w: Rec = {
      index: r.index, name: nm, female: !!r.female, group: r.group, portrait: r.portrait, type_ids: tids, types: tids.map((t) => TYPES[t]),
      power: r.power, wisdom: r.wisdom, charisma: r.charisma, capacity: r.capacity,
      saihai: sk ? r.saihai : null, skill: sk ? sk.name : null,
      next_rank: r.next_rank < 252 ? r.next_rank : null, rankup_link: r.rankup_link, rankup_conditions: conds,
    };
    if (ms) {
      const row = Array.from(ms.subarray(r.index * 200, (r.index + 1) * 200));
      w.max_sync = row;
      w.perfect_link = row.map((v, k) => (v === 100 && k < 200 ? k : -1)).filter((k) => k >= 0);
      w.perfect_link_names = w.perfect_link.map((k: number) => pk[k].name);
    }
    wl.push(w);
  }
  const prev = new Map<number, number>();
  for (const w of wl) if (w.next_rank !== null) prev.set(w.next_rank, w.index);
  for (const w of wl) {
    let n = 1, k = w.index;
    while (prev.has(k)) { k = prev.get(k)!; n++; }
    w.rank = n;
  }
  out.Warlord = wl;
  (out as Record<string, unknown>).WarlordNames = names;
  for (const s of sa) {
    const effs: Rec[] = [];
    ([[s.effect1, s.param], [s.effect2, s.effect2_arg], [s.effect3, s.w18_a]] as number[][]).forEach(([e, arg]) => {
      if (e !== 64) effs.push({ id: e, name: SAIHAI_EFFECT[String(e)] ?? '?', arg });
    });
    s.effects = effs;
    s.turns = s.target;
    s.dummy = s.name.startsWith('dummy');
  }
}

/** Every decoded table. */
export function decodeAll(ctx: BuildContext): Record<string, unknown> {
  const out: Record<string, Rec[]> = {};
  for (const key of Object.keys(TABLES)) out[key] = loadTable(ctx, key);
  post(out);
  postWarlords(out, ctx);
  return out;
}

export function enums(): Record<string, unknown> {
  return { types: TYPES, type_none: TYPE_NONE, saihai_effect: SAIHAI_EFFECT, rankup_cond: RANKUP_COND, waza_effect: WAZA_EFFECT, item_kind: ITEM_KIND, terrain: TERRAIN };
}

// ------------------------------------------------------------------ movement data
function movementFiles(ctx: BuildContext, arm: Arm): Record<string, unknown> {
  const words = (addr: number, n: number, signed = false): number[] => Array.from({ length: n }, (_, i) => (signed ? s32 : u32)(arm.arm9, addr - ARM9_BASE + 4 * i));
  const aff = Array.from({ length: 17 }, (_, r) => words(0x020ae868 + r * 28 * 4, 28));
  if (aff[0][0] !== 1 || aff[2][2] !== 1 || aff[5][19] !== 1 || aff[8][17] !== 1) throw new Error('movement: terrain affinity signature mismatch');
  const terrain: Rec[] = [];
  for (let t = 0; t < 28; t++) {
    terrain.push({
      id: t, label: t < 17 ? TERRAIN_TYPE_LABEL[t] : TERRAIN_EXTRA_LABEL[String(t)],
      favoured_by_types: aff.map((row, ty) => (row[t] ? ty : -1)).filter((ty) => ty >= 0),
      blocked: t === 23 || t === 24,
      hazard_entry_type: t < 17 ? t : null,
      range_penalty: ({ 20: 'not immune', 21: 'unless Ground type', 19: 'unless Ice type' } as Record<number, string>)[t] ?? null,
      slippery: t === 5,
    });
  }
  const keys = ['period', 'amp', 'scale', 'shadow_a', 'shadow_b', 'base'];
  const bob = Array.from({ length: 5 }, (_, s) => Object.fromEntries(words(0x020afe4c + s * 24, 6, true).map((v, i) => [keys[i], v])));
  // per-species billboard bounds from POKEMON_PAC
  const pac = link(ctx.get('graphics/model_pokemon/POKEMON_PAC.ALL'));
  const anchors: Rec[] = [];
  for (let i = 1; i < 200; i++) {
    try {
      if (!pac[i] || !pac[i].length) continue;
      let bmd = null;
      for (const e of parsePac(pac[i])) if (e.magic === 'BMD0') bmd = parseBmd0(pac[i], e.offset);
      if (!bmd || !bmd.models.length) continue;
      const m = bmd.models[0];
      const vs = m.meshes.flatMap((me) => me.tris.flat());
      if (!vs.length) continue;
      const rng = (f: (v: (typeof vs)[number]) => number): [number, number] => { let lo = Infinity, hi = -Infinity; for (const v of vs) { const x = f(v); if (x < lo) lo = x; if (x > hi) hi = x; } return [lo, hi]; };
      const mt = m.materials[m.meshes[0].material];
      const [u0, u1] = rng((v) => v.uv[0]), [v0, v1] = rng((v) => v.uv[1]);
      anchors.push({ pac_index: i, record: i - 1, dex: parseInt(m.name.slice(7), 10), x: rng((v) => v.pos[0]), y: rng((v) => v.pos[1]), z: rng((v) => v.pos[2]), uv_px: [u0, u1, v0, v1], tex: [mt.w, mt.h] });
    } catch { /* species without a usable model: skipped, like the Python tool */ }
  }
  return {
    terrain: { terrain, pass_class: { 0: 'free', 1: 'Flying type or Levitate only', 2: 'hazard (type == terrain, Flying, Levitate, one ROM ability on 1)', 3: 'same as 2' } },
    SpriteBob: { states: bob, note: 'y = (amp*sin(2pi*idx/72) + base) * scale (4.12 fixed), idx = floor(((t mod period)*72)/period); state 3 = no bob' },
    SpriteAnchor: anchors,
  };
}

export async function buildTables(ctx: BuildContext): Promise<PackFile[]> {
  const files: PackFile[] = [];
  const dec = decodeAll(ctx);
  ctx.report(1, 4);
  for (const [k, v] of Object.entries(dec)) files.push({ path: `tables/${k}.json`, bytes: jsonBytes(v) });
  files.push({ path: 'tables/enums.json', bytes: jsonBytes(enums()) });
  const arm = loadArm(ctx.rom);
  ctx.report(2, 4);
  files.push({ path: 'tables/rules.json', bytes: jsonBytes(buildRules(arm)) });
  ctx.report(3, 4);
  for (const [k, v] of Object.entries(movementFiles(ctx, arm))) files.push({ path: `tables/${k}.json`, bytes: jsonBytes(v) });
  ctx.report(4, 4);
  return files;
}
