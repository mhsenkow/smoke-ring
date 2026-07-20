/**
 * Other integral trees in the sky — fully voxelated, same generator as home.
 */

import { generateIntegralTree, type GeneratedTree, type TreeParams } from './treeGen';

export const SKY_TREE_NEAR: TreeParams = {
  trunkLength: 90,
  trunkRadius: 5,
  tuftRx: 14,
  tuftRy: 16,
  tuftRz: 12,
  tuftBend: 18,
  seed: 'sky-tree-near',
};

export const SKY_TREE_FAR: TreeParams = {
  trunkLength: 70,
  trunkRadius: 4,
  tuftRx: 11,
  tuftRy: 12,
  tuftRz: 10,
  tuftBend: 14,
  seed: 'sky-tree-far',
};

export interface SkyTree {
  id: number;
  tree: GeneratedTree;
  /** Tactical / CW frame origin of this tree's body. */
  x: number;
  y: number;
  z: number;
}

export function spawnSkyTrees(homeSeed: string): SkyTree[] {
  const a = generateIntegralTree(
    { ...SKY_TREE_NEAR, seed: homeSeed + '-sky-a' },
    201,
  );
  const b = generateIntegralTree(
    { ...SKY_TREE_FAR, seed: homeSeed + '-sky-b' },
    202,
  );
  return [
    {
      id: 201,
      tree: a,
      x: 15,
      y: 200,
      z: 35,
    },
    {
      id: 202,
      tree: b,
      x: -25,
      y: -240,
      z: -45,
    },
  ];
}
