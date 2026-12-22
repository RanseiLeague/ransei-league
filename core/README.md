# conquest-core: deterministic battle rules

Pure TypeScript rules engine for the unofficial Pokemon Conquest fan port. No DOM, no I/O, no
`Date`/`Math.random`, no game data. Data arrives at runtime (from the player's ROM-built data pack).

## Architecture
```
(Setup, seed) --newBattle--> BattleState --reduce(state, action)--> BattleState
```
* `BattleState` and `Action` are plain JSON. A battle is fully reproducible from `(setup, seed, actions[])`
  (`replay`). `hashState(state)` is a 16-hex fingerprint of the dynamic state (not GameData/map) for lockstep desync checks.
* `validate(state, action)` -> `{ok:true} | {ok:false, reason}`; `reduce` throws on illegal actions, so a
  client rejects a bad remote action with `validate` first. `legalActions(state)` enumerates moves for the side to play.
* All maths is integer (percent = x/100 with explicit `Math.floor`). Ids equal array indices in `GameData`.
* RNG is an `RngAlgo` (`init(seed)->number[]`, `step(state)->u32`); its state lives in `BattleState.rngState`
  and is hashed. Default `sfc32`. Pass another via `deps.rng` everywhere (`newBattle`, `reduce`, `replay`).
* Extension: `Hooks { onEvent, modifyDamage }` in `Deps` (abilities, warlord skills, statuses, gimmicks, knockback).
  `step()` returns the events (`moved`, `attacked`, `damaged`, `ko`, `turnStart`, `battleEnd`...) for animation/UI.

## Files
`types.ts` data + state + actions - `rng.ts` - `grid.ts` helpers/rotation - `movement.ts` Dijkstra reach -
`attack.ts` shapes/targets - `damage.ts` PLACEHOLDER formula - `battle.ts` setup/validate/legal/reduce/replay -
`ai.ts` greedy AI + `simulateAI` - `hash.ts` - `adapters.ts` grid.json -> MapDef.

## Run
```
export PATH=/opt/homebrew/bin:$PATH
cd core
npm test        # node --test "test/*.test.ts"  (Node 25 needs a glob; a bare directory arg does not work)
npm run build   # esbuild via npx -> dist/core.js (ESM, gitignored)
```
Only erasable TypeScript is used (no enums/namespaces/parameter properties) so Node runs `.ts` directly.
Tests use invented fixture data only (`test/fixture.ts`).
