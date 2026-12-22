// Six built-in scenes (R03). A scene joins a background and a starting mix.
// Starting mixes are first proposals, to be refined by listening (R03, §09).

import { SOURCES, type SourceId } from '../audio/sources.ts';
import { defaultTimer, type Recipe, type SceneId } from './recipe.ts';

export interface SceneInfo {
  id: SceneId;
  layers: [SourceId, number][];
}

export const SCENES: SceneInfo[] = [
  // R01 example: open the lake, add rain from the library, press Play.
  { id: 'lake', layers: [['forest', 100], ['ocean', 20]] },
  { id: 'ocean', layers: [['ocean', 75], ['wind', 25]] },
  { id: 'stream', layers: [['stream', 70], ['forest', 55]] },
  { id: 'fireplace', layers: [['fire', 80]] },
  { id: 'cabin', layers: [['fire', 50], ['rain', 50]] },
  { id: 'meadow', layers: [['crickets', 55], ['wind', 20]] },
];

export function sceneRecipe(id: SceneId): Recipe {
  const scene = SCENES.find(s => s.id === id) ?? SCENES[0];
  return {
    scene: scene.id,
    layers: scene.layers.map(([source, level]) => ({ source, level, on: true })),
    timer: defaultTimer(), dynamics: 'natural',
  };
}

/** R04 proposal: a new user without a choice gets rain as a quick example. */
export function quickExample(): Recipe {
  return { scene: 'cabin', layers: [{ source: 'rain', level: SOURCES.rain.start, on: true }], timer: defaultTimer(), dynamics: 'natural' };
}
