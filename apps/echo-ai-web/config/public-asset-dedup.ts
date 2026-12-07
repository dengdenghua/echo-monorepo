/**
 * Retired legacy 3D pet authoring assets list.
 *
 * The standalone FBX/GLB pet copies historically duplicated under `public/assets/`
 * and `../pet-sidecar/models/` were retired during monorepo consolidation; the
 * companion pet now loads directly from `packages/electron-shared/companion-assets/`.
 */
export interface DeduplicatedPetAsset {
  readonly publicPath: string;
  readonly canonicalPath: string;
}

export const RETIRED_PET_PUBLIC_ASSETS = [
  "assets/章鱼.fbx",
  "assets/character_rigged.glb",
] as const;

export const WEB_BUILD_DEDUPLICATED_PET_ASSETS: readonly DeduplicatedPetAsset[] =
  [];
