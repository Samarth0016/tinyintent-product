import { NativeModule, requireNativeModule } from 'expo';

export type ContactMatch = { name: string; number: string };

declare class TinyIntentActionsModule extends NativeModule<{}> {
  externalFilesDir(): string;
  setTimer(seconds: number, label: string | null, skipUi: boolean): void;
  /** days: java.util.Calendar constants, SUNDAY=1 .. SATURDAY=7 */
  setAlarm(hour: number, minute: number, label: string | null, days: number[] | null, skipUi: boolean): void;
  insertCalendarEvent(title: string, beginMs: number, allDay: boolean): void;
  /** Saves the event directly, with a notification at the start. Event id, or null without permission or a calendar. */
  insertEventDirect(title: string, beginMs: number, allDay: boolean): number | null;
  /** Deletes an event saved by insertEventDirect (Undo). */
  deleteEvent(id: number): boolean;
  /** Starts the call directly (ACTION_CALL); false without CALL_PHONE. */
  placeCall(number: string): boolean;
  setTorch(on: boolean): void;
  launchApp(name: string): string | null;
  /** returns the resulting media volume in percent */
  setVolume(action: string, level: number): number;
  /** returns the package that handled it, or null if Android chose (e.g. browser fallback) */
  openUrl(url: string, packageName: string | null): string | null;
  openSettings(action: string): void;
  /** Every contact with a phone number; requires READ_CONTACTS. */
  allContacts(): Promise<ContactMatch[]>;
  writeFile(relativePath: string, content: string, append: boolean): string;
  readFile(relativePath: string): string | null;
  listFiles(relativeDir: string): { name: string; size: number }[];
  /** true when the package has no INTERNET permission (it cannot reach the network). */
  lacksInternet(packageName: string): boolean;
  /** Installed TTS voices that need no network (Voice.isNetworkConnectionRequired false). */
  offlineVoices(): Promise<{ id: string; lang: string }[]>;
  cpuCount(): number;
  /** FLAG_KEEP_SCREEN_ON on the current activity (evals/benches: a dark screen runs ~3x slower). */
  keepScreenOn(on: boolean): void;
}

export default requireNativeModule<TinyIntentActionsModule>('TinyIntentActions');
