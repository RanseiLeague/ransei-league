// Generation worker of the route lab (routelab.js poolRun): rebuilds the donor contexts from the packed data (ctxpack.js) and runs genjob.js runGen jobs off the page thread. Design choice, not ROM: only the labs / route lab use it.
import { setColours, setEdgeSigs, setGrounds } from './tilesolve.js';
import { setFeatureThemes } from './feature.js';
import { unpackEnv } from './ctxpack.js';
import { runGen } from './genjob.js';
import { setStructureData } from './structlib.js';
let E = null, PROPS = null;
self.onmessage = ev => {
  const m = ev.data;
  if (m.type === 'init') { try { const t0 = Date.now(); self.postMessage({ type: 'log', text: 'init received' }); setColours(m.colours); setEdgeSigs(m.sigs); setGrounds(m.grounds); setFeatureThemes(m.featureThemes); PROPS = m.props; setStructureData(m.structureChunks || null, m.structureRules || null);   /* the structure library's two design files (data/design/map_structure_*.json); the switch itself is the job option O.structShift */ self.postMessage({ type: 'log', text: 'tables set ' + (Date.now() - t0) + ' ms' }); E = unpackEnv(m.pack, m.generatable); self.postMessage({ type: 'log', text: 'contexts rebuilt ' + (Date.now() - t0) + ' ms' }); self.postMessage({ type: 'ready' }); } catch (e) { self.postMessage({ type: 'initerror', message: String(e && e.stack || e) }); } return; }
  if (m.type === 'job') { try { self.postMessage({ type: 'done', id: m.id, result: runGen(m.recipe, m.O, E, { props: PROPS, okIds: new Set(m.okIds) }) }); } catch (e) { self.postMessage({ type: 'error', id: m.id, message: String(e && e.stack || e) }); } }
};
