// Shared builder types.
import type { RomFile } from './nitrofs.ts';
import type { RomInfo } from './rom.ts';

export interface PackFile { path: string; bytes: Uint8Array }

export interface Progress {
  /** Stable step id, e.g. 'maps'. */
  step: string;
  /** Human-readable step name. */
  label: string;
  stepIndex: number;
  stepCount: number;
  /** Items finished / total within this step (total 0 = unknown). */
  done: number;
  total: number;
  /** Overall 0..1 estimate. */
  fraction: number;
}
export type OnProgress = (p: Progress) => void;

export interface SectionInfo {
  status: 'complete' | 'pending';
  [k: string]: unknown;
}

/** Everything a build step can see and contribute to. */
export interface BuildContext {
  rom: Uint8Array;
  info: RomInfo | null;
  fs: Map<string, RomFile>;
  /** Bytes of a ROM file by path (a view, no copy). Throws when missing. */
  get(path: string): Uint8Array;
  has(path: string): boolean;
  /** Report progress inside a step. */
  report(done: number, total: number): void;
  /** Sections for the manifest. */
  sections: Record<string, SectionInfo>;
  /** Fragments merged into index.json. */
  index: Record<string, unknown>;
  /** Free-form counters shown in the summary and manifest. */
  counts: Record<string, number>;
  /** In-memory hand-over between steps (not part of the pack). The maps step leaves the per-map inputs of the map-builder tile library here. */
  shared: { mapInputs?: MapInput[] };
}
/** One battlefield as the tile-library step needs it (tools/lib/maptiles.mjs): grid.json, OBJ / MTL / ds text and the texture PNGs by the name the MTL gives. `rgba` = the decoded pixels of each PNG (same object key). */
export interface MapInput { id: string; grid: unknown; objText: string; mtlText: string; ds: unknown; textures: Record<string, Uint8Array>; rgba: Record<string, { w: number; h: number; data: Uint8Array }> }

export interface BuildStep {
  id: string;
  label: string;
  run(ctx: BuildContext): AsyncGenerator<PackFile, void, void>;
}
