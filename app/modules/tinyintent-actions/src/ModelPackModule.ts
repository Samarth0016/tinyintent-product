import { NativeModule, requireNativeModule } from 'expo';

// RELEASE_PLAN.md Phase 5: Play Asset Delivery for the fast-follow pack "model_pack" (ModelPack.kt).

/** Play's pack states, plus `unavailable`: this install didn't come from Play (adb, sideload), so there is no pack. */
export type PackStatus =
  | 'unavailable'
  | 'unknown'
  | 'pending'
  | 'downloading'
  | 'transferring'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'waitingWifi'
  | 'notInstalled'
  | 'requiresConfirmation';

/** `error`: Play's AssetPackErrorCode (0 = none, -10 = not enough storage). Bytes are 0 until Play knows them. */
export type PackState = { status: PackStatus; error: number; downloaded: number; total: number };

declare class ModelPackModule extends NativeModule<{ onModelPack: (s: PackState) => void }> {
  /** The pack's assets folder (the model is at <it>/models/<file>), or null while it isn't on the phone. */
  modelPackPath(): string | null;
  modelPackState(): Promise<PackState>;
  /** Starts, resumes or retries the download; progress then arrives as onModelPack events. */
  fetchModelPack(): Promise<PackState>;
  /** Play's "use mobile data?" dialog. True if the user agreed. */
  confirmCellular(): Promise<boolean>;
  /** Deletes the pack (FR-32). Release the model first. */
  removeModelPack(): Promise<boolean>;
}

export default requireNativeModule<ModelPackModule>('TinyIntentModelPack');
