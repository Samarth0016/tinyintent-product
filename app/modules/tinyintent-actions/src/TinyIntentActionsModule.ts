import { NativeModule, requireNativeModule } from 'expo';

export type ContactMatch = { name: string; number: string };

declare class TinyIntentActionsModule extends NativeModule<{}> {
  externalFilesDir(): string;
  setTimer(seconds: number, label: string | null, skipUi: boolean): void;
  /** days: java.util.Calendar constants, SUNDAY=1 .. SATURDAY=7 */
  setAlarm(hour: number, minute: number, label: string | null, days: number[] | null, skipUi: boolean): void;
  insertCalendarEvent(title: string, beginMs: number, allDay: boolean): void;
  setTorch(on: boolean): void;
  launchApp(name: string): string | null;
  /** returns the resulting media volume in percent */
  setVolume(action: string, level: number): number;
  /** returns the package that handled it, or null if Android chose (e.g. browser fallback) */
  openUrl(url: string, packageName: string | null): string | null;
  openSettings(action: string): void;
  findContact(name: string): ContactMatch | null;
  writeFile(relativePath: string, content: string, append: boolean): string;
  listFiles(relativeDir: string): { name: string; size: number }[];
  /** FLAG_KEEP_SCREEN_ON on the current activity (evals/benches: a dark screen runs ~3x slower). */
  keepScreenOn(on: boolean): void;
}

export default requireNativeModule<TinyIntentActionsModule>('TinyIntentActions');
