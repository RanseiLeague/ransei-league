// Node check of the cue maps that need no sound pack: node labs/shared/sound/cues_test.mjs
import { CUE, CUE_COUNT, UI_CUES, EVENT_CUES, eventCue } from './cues.js';
import { SoundEngine } from './engine.js';
let bad = 0; const fail = (m) => { bad++; console.log('FAIL', m); }; const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(`${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
// GYM_CLEARED (user Q6): the ROM's success fanfare GOOD_RESULT (27), typed 'fanfare', reachable as event id and as sfx.ui('gymCleared')
eq(CUE.GYM_CLEARED, CUE.GOOD_RESULT, 'GYM_CLEARED is the GOOD_RESULT fanfare'); eq(CUE.GYM_CLEARED, 27, 'cue id 27');
eq(EVENT_CUES.GYM_CLEARED, { cue: 27, kind: 'fanfare' }, 'event map'); eq(eventCue('GYM_CLEARED'), 27, 'eventCue'); eq(UI_CUES.gymCleared, 27, 'ui name');
eq(eventCue('NO_SUCH_EVENT'), -1, 'unknown event is -1 (silent)');
for (const [id, e] of Object.entries(EVENT_CUES)) if (!(e.cue >= 0 && e.cue < CUE_COUNT) || !['fanfare'].includes(e.kind)) fail('bad event entry ' + id);
// fallback: a pack without sound (no loader result) stays silent, never throws
const eng = new SoundEngine({ loader: async () => { throw new Error('no pack'); }, AudioContext: undefined, storage: { getItem: () => null, setItem() {} } });
try { eng.ui('gymCleared'); eng.ui('noSuchUi'); } catch (e) { fail('ui() threw without a pack: ' + e.message); }
console.log(bad ? bad + ' FAILED' : 'ALL OK'); process.exit(bad ? 1 : 0);
