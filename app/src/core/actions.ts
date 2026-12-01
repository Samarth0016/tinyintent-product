import { Alert, Linking, PermissionsAndroid } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import { getSettings, setSettings } from '../store';
import { autoDialable, CLEAR_TIER, matchContactsTiered, type Contact } from './contacts';
import { HELPLINE, safetyRule, type SafetyRule } from './safety';
import { CAL_DAY, clockTime, dayPhrase, hm, reminderStart, repeatPhrase, spokenDuration } from './time';
import type { Parsed } from './validate';

// The dispatcher: one handler per intent (SRS section 7). Started from research tinyintent/app/src/actions.ts.
// Each handler does the action and returns the sentence the user reads (and hears, FR-24) plus the values its result
// card shows (FR-20). Messages stop at the system composer (FR-22). Calls and reminders run hands-free when the plan
// 8.4 conditions hold (a countdown for calls, Undo for reminders); otherwise they stop at the dialer / calendar editor.

/**
 * `view` holds the resolved values (contact found, start time, volume reached) for the result card.
 * `choices`: several contacts matched (FR-25); nothing was done yet, and the user's pick goes back into `execute`.
 */
export type ActionResult = { ok: boolean; message: string; view?: View; choices?: Contact[] } & FollowUp;
export type View = Record<string, string | number | boolean | null | undefined>;
type E = Record<string, any>;
type Done = { message: string; view?: View } & FollowUp;
/**
 * countdown: nothing has happened yet; the screen counts down and calls `run`, or the user cancels (plan 8.3).
 * undo: the action already happened and can be reversed from the card (plan 8.2).
 */
type FollowUp = { countdown?: { seconds: number; run: () => Promise<ActionResult> }; undo?: () => ActionResult };

/** Where a command came from. Only the user's own voice or typing may run hands-free (plan 8.4); links never do. */
export type Source = 'voice' | 'text' | 'link';
/**
 * `retried`: the model's first answer failed validation and was redone with the grammar (auto mode).
 * `input`: what the user said or typed, for the plan 8.7 safety rules (safety.ts).
 */
export type RunContext = { source?: Source; retried?: boolean; input?: string };
const handsFree = (ctx: RunContext) => (ctx.source === 'voice' || ctx.source === 'text') && !ctx.retried;

export const CALL_COUNTDOWN_S = 3;
/** Plan 8.8: above this media volume (percent), ask first, to protect hearing with headphones. */
export const VOLUME_CAP = 80;

/** A failure with a sentence written for the user (NFR-11). Anything else thrown is a bug and gets the generic one. */
export class Sorry extends Error {}
/** Several contacts fit the name; ask instead of guessing (FR-25). */
class Choose {
  // Plain fields, not constructor shorthand: Node's type stripping (test/actions.test.mts) can't run the shorthand.
  readonly name: string;
  readonly choices: Contact[];
  constructor(name: string, choices: Contact[]) {
    this.name = name;
    this.choices = choices;
  }
}
const SOMETHING_WRONG = "That didn't work on this phone. Please try again.";

/** Prefix for contact numbers stored without a country code (WhatsApp needs one). */
const DEFAULT_COUNTRY_CODE = '91';

const SETTINGS: Record<string, string> = {
  wifi: 'android.settings.panel.action.WIFI',
  bluetooth: 'android.settings.BLUETOOTH_SETTINGS',
  display: 'android.settings.DISPLAY_SETTINGS',
  sound: 'android.settings.SOUND_SETTINGS',
  battery: 'android.intent.action.POWER_USAGE_SUMMARY',
  location: 'android.settings.LOCATION_SOURCE_SETTINGS',
  airplane_mode: 'android.settings.AIRPLANE_MODE_SETTINGS',
  mobile_data: 'android.settings.panel.action.INTERNET_CONNECTIVITY',
  notifications: 'android.settings.NOTIFICATION_SETTINGS',
  storage: 'android.settings.INTERNAL_STORAGE_SETTINGS',
  apps: 'android.settings.APPLICATION_SETTINGS',
};
export const SETTING_NAMES: Record<string, string> = {
  wifi: 'Wi-Fi', bluetooth: 'Bluetooth', display: 'Display', sound: 'Sound', battery: 'Battery', location: 'Location',
  airplane_mode: 'Airplane mode', mobile_data: 'Mobile data', notifications: 'Notifications', storage: 'Storage', apps: 'Apps',
};

const APP_ALIASES: Record<string, string> = {
  'google maps': 'maps',
  'play store': 'play store',
  'google play': 'play store',
  photos: 'gallery',
  browser: 'chrome',
  phone: 'phone',
  dialer: 'phone',
};

const NAV_MODES = new Set(['driving', 'walking', 'transit', 'bicycling']);
const PHONE_NUMBER = /^\+?[\d\s()-]{6,}$/;

/**
 * FR-31: contacts permission is asked here, on the first call or message. A spoken number skips it entirely.
 * FR-25: one match is used, several become a picker, none returns null.
 * `clear`: the user picked it, said the number, or the name matched whole (plan 8.4); a partial or near match isn't.
 */
async function contactFor(name: string, pick?: Contact): Promise<{ c: Contact | null; clear: boolean }> {
  if (pick) return { c: pick, clear: true };
  if (PHONE_NUMBER.test(name)) return { c: { name, number: name.replace(/[^\d+]/g, '') }, clear: true };
  const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CONTACTS);
  if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Sorry(`I need contacts access to find ${name}. You can also say the number.`);
  }
  const { tier, hits } = matchContactsTiered(name, await Actions.allContacts());
  if (hits.length > 1) throw new Choose(name, hits);
  return { c: hits[0] ?? null, clear: tier >= CLEAR_TIER };
}

const ask = (title: string, message: string, yes: string, no: string) =>
  new Promise<boolean>((resolve) =>
    Alert.alert(
      title,
      message,
      [
        { text: no, style: 'cancel', onPress: () => resolve(false) },
        { text: yes, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );

/**
 * Plan 8.1/8.6, FR-31: true when calls may start by themselves. The first time, explain the countdown and ask for
 * CALL_PHONE; a "Not now" or a denial turns the setting off, and calls keep opening the dialer.
 */
export async function mayAutoCall(): Promise<boolean> {
  const s = getSettings();
  if (!s.autoCall) return false;
  const perm = PermissionsAndroid.PERMISSIONS.CALL_PHONE;
  if (await PermissionsAndroid.check(perm)) return true;
  if (s.callAsked) return false;
  setSettings({ callAsked: true });
  const yes = await ask(
    'Call right away?',
    `TinyIntent can start calls by itself, after a ${CALL_COUNTDOWN_S}-second countdown you can cancel. You can change this in Settings.`,
    'Allow',
    'Not now',
  );
  const ok = yes && (await PermissionsAndroid.request(perm)) === PermissionsAndroid.RESULTS.GRANTED;
  if (!ok) setSettings({ autoCall: false });
  return ok;
}

/** Plan 8.2, FR-31: calendar access, asked once on the first reminder. Without it, reminders open the editor. */
async function mayWriteCalendar(): Promise<boolean> {
  const P = PermissionsAndroid.PERMISSIONS;
  const perms = [P.READ_CALENDAR, P.WRITE_CALENDAR];
  if ((await PermissionsAndroid.check(perms[0])) && (await PermissionsAndroid.check(perms[1]))) return true;
  if (getSettings().calendarAsked) return false;
  setSettings({ calendarAsked: true });
  const r = await PermissionsAndroid.requestMultiple(perms);
  return perms.every((p) => r[p] === PermissionsAndroid.RESULTS.GRANTED);
}

const dial = (number: string) => Linking.openURL(`tel:${encodeURIComponent(number)}`);

function waNumber(number: string): string {
  const digits = number.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  const local = digits.replace(/^0+/, '');
  return local.length === 10 ? DEFAULT_COUNTRY_CODE + local : local;
}

const handlers: Record<string, (e: E, pick: Contact | undefined, ctx: RunContext) => Promise<Done>> = {
  async set_timer(e) {
    Actions.setTimer(e.duration_seconds, e.label ?? null, true);
    return { message: `Timer set for ${spokenDuration(e.duration_seconds)}.` };
  },
  async set_alarm(e) {
    const [h, m] = hm(e.time);
    const days = Array.isArray(e.days) ? e.days.map((d: string) => CAL_DAY[d]) : null;
    Actions.setAlarm(h, m, e.label ?? null, days, true);
    const repeat = repeatPhrase(e.days);
    return {
      message: `Alarm set for ${clockTime(h, m)}${repeat ? ` ${repeat}` : ''}.`,
      view: { clock: clockTime(h, m), repeat },
      // Plan 8.8: there's no API to delete an alarm, only to ask the Clock app to dismiss it.
      undo: () =>
        Actions.dismissAlarm(h, m)
          ? { ok: true, message: `Asked your Clock app to turn off the ${clockTime(h, m)} alarm.` }
          : { ok: false, message: "Your Clock app can't do that from here. You can turn the alarm off there." },
    };
  },
  async create_reminder(e, _pick, ctx) {
    const { begin, allDay } = reminderStart(e);
    const when = allDay ? dayPhrase(begin) : `${dayPhrase(begin)} at ${clockTime(begin.getHours(), begin.getMinutes())}`;
    // Plan 8.2: save it directly; null means no calendar account, so fall back to the editor.
    const id = handsFree(ctx) && (await mayWriteCalendar()) ? Actions.insertEventDirect(e.text, begin.getTime(), allDay) : null;
    if (id != null) {
      return {
        message: `Reminder saved for ${when}.`,
        view: { when, saved: true },
        undo: () =>
          Actions.deleteEvent(id)
            ? { ok: true, message: 'Reminder removed.' }
            : { ok: false, message: "I couldn't remove it. You can delete it in your calendar." },
      };
    }
    Actions.insertCalendarEvent(e.text, begin.getTime(), allDay);
    return { message: `Reminder ready for ${when}. Tap Save to keep it.`, view: { when } };
  },
  async send_message(e, pick) {
    const { c } = await contactFor(e.contact, pick);
    const body = encodeURIComponent(e.text);
    const app = e.app === 'whatsapp' ? 'WhatsApp' : 'SMS';
    if (e.app === 'whatsapp') {
      if (!c) throw new Sorry(`I couldn't find ${e.contact} in your contacts.`);
      if (!Actions.openUrl(`https://wa.me/${waNumber(c.number)}?text=${body}`, 'com.whatsapp')) {
        throw new Sorry("WhatsApp isn't installed on this phone.");
      }
    } else {
      await Linking.openURL(`smsto:${c ? encodeURIComponent(c.number) : ''}?body=${body}`);
    }
    if (!c) return { message: `I couldn't find ${e.contact}, so pick who it goes to, then tap Send.`, view: { to: null, app } };
    return { message: `Message to ${c.name} is ready. Tap Send.`, view: { to: c.name, app } };
  },
  async call_contact(e, pick, ctx) {
    const { c, clear } = await contactFor(e.contact, pick);
    if (!c) throw new Sorry(`I couldn't find ${e.contact} in your contacts.`);
    const view = { to: c.name, number: c.number };
    // Plan 8.4: all conditions, cheapest first; mayAutoCall last because it can ask the user.
    if (handsFree(ctx) && clear && autoDialable(c.number) && (await mayAutoCall())) {
      return {
        message: `Calling ${c.name}.`,
        view: { ...view, auto: true },
        countdown: {
          seconds: CALL_COUNTDOWN_S,
          run: async () => {
            if (Actions.placeCall(c.number)) return { ok: true, message: `Calling ${c.name}.`, view: { ...view, started: true } };
            await dial(c.number); // permission revoked meanwhile: the dialer still works
            return { ok: true, message: `Ready to call ${c.name}. Tap Call.`, view };
          },
        },
      };
    }
    await dial(c.number);
    return { message: `Ready to call ${c.name}. Tap Call.`, view };
  },
  async play_media(e) {
    const q = encodeURIComponent(e.query);
    const app = e.app === 'spotify' ? 'Spotify' : 'YouTube';
    const via =
      e.app === 'spotify'
        ? Actions.openUrl(`spotify:search:${q}`, 'com.spotify.music')
        : Actions.openUrl(`https://www.youtube.com/results?search_query=${q}`, 'com.google.android.youtube');
    return { message: `Looking for ${e.query} on ${app}.`, view: { app, inBrowser: !via } };
  },
  async open_app(e) {
    const name = String(e.app).toLowerCase().trim();
    const label = Actions.launchApp(APP_ALIASES[name] ?? name);
    if (!label) throw new Sorry(`I couldn't find an app called ${e.app} on this phone.`);
    return { message: `Opening ${label}.`, view: { label } };
  },
  async flashlight(e) {
    try {
      Actions.setTorch(e.state === 'on');
    } catch {
      throw new Sorry("This phone's flashlight isn't available right now.");
    }
    return { message: `Flashlight ${e.state}.` };
  },
  async set_volume(e) {
    // Plan 8.8: going above the cap asks first ("up" raises two steps).
    const now = Actions.getVolume();
    const target = e.action === 'set' ? (e.level ?? 50) : e.action === 'up' ? now.pct + 2 * now.step : 0;
    if (target > VOLUME_CAP && target > now.pct) {
      const yes = await ask('Turn the volume up that high?', 'Loud sound can hurt your hearing, especially with headphones.', 'Turn it up', 'Not now');
      if (!yes) return { message: `Volume left at ${now.pct}%.`, view: { pct: now.pct } };
    }
    const pct = Actions.setVolume(e.action, e.level ?? 50);
    const what = { up: 'turned up', down: 'turned down', mute: 'muted', unmute: 'unmuted', set: 'set' }[e.action as string];
    return { message: `Volume ${what}${e.action === 'mute' ? '' : `, now ${pct}%`}.`, view: { pct } };
  },
  async open_setting(e) {
    try {
      Actions.openSettings(SETTINGS[e.setting]);
    } catch {
      Actions.openSettings('android.settings.SETTINGS');
    }
    return { message: `Opening ${SETTING_NAMES[e.setting]} settings.` };
  },
  async web_search(e) {
    await Linking.openURL(`https://www.google.com/search?q=${encodeURIComponent(e.query)}`);
    return { message: `Searching the web for ${e.query}.` };
  },
  async navigate(e) {
    const mode = NAV_MODES.has(e.mode) ? `&travelmode=${e.mode}` : '';
    const via = Actions.openUrl(
      `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(e.destination)}${mode}`,
      'com.google.android.apps.maps',
    );
    return { message: `Getting directions to ${e.destination}.`, view: { inBrowser: !via } };
  },
  async add_note(e) {
    Actions.writeFile('notes.txt', `${new Date().toISOString()}\t${e.text}\n`, true);
    return { message: 'Saved to your notes.' };
  },
  async unknown(e) {
    return { message: UNKNOWN[e.reason] ?? UNKNOWN['unsupported task'] };
  },
};

/** FR-23: one authored sentence per reason. "missing ..." asks for exactly what to add. */
export const UNKNOWN: Record<string, string> = {
  'chit-chat': "I can't chat yet, but I can set timers, alarms and reminders, call, text, and more.",
  'unsupported task': "I can't do that yet. Try a timer, an alarm, a reminder, a call or a message.",
  gibberish: "Sorry, I didn't get that. Try saying it another way.",
  'missing duration': 'How long should the timer be?',
  'missing time': 'What time should I set it for?',
  'missing text': 'What should it say?',
  'missing contact': 'Who is it for?',
  'missing query': 'What should I look for?',
  'missing app': 'Which app should I open?',
  'missing destination': 'Where do you want to go?',
};

/**
 * Plan 8.7: an emergency opens the dialer with the number filled in; a crisis shows the Tele-MANAS card, whose button
 * opens the dialer. Neither dials by itself. The spoken sentence avoids reading numbers out.
 */
async function safetyAction(rule: SafetyRule): Promise<Done> {
  if (rule.kind === 'emergency') {
    await dial(rule.number);
    return { message: 'The emergency number is ready. Tap Call.', view: { safety: 'emergency', number: rule.number } };
  }
  return {
    message: "You don't have to go through this alone. At Tele-MANAS, a trained counsellor will listen, free, day or night. Tap Call when you're ready.",
    view: { safety: 'crisis', number: HELPLINE },
  };
}

/**
 * Runs the handler for an already-validated parse; `pick` is the contact chosen from a picker. Never throws.
 * Without a `source` (or from a link) nothing runs hands-free: calls open the dialer, reminders the editor.
 * The plan 8.7 safety rules go first, on the user's own words (`ctx.input`).
 */
export async function execute(p: Parsed, pick?: Contact, ctx: RunContext = {}): Promise<ActionResult> {
  try {
    const rule = !pick && ctx.input !== undefined ? safetyRule(ctx.input, p.intent, p.entities) : null;
    const done = rule ? await safetyAction(rule) : await handlers[p.intent](p.entities, pick, ctx);
    return { ok: true, ...done };
  } catch (err) {
    if (err instanceof Choose) return { ok: true, message: `Which ${err.name}?`, choices: err.choices };
    if (err instanceof Sorry) return { ok: false, message: err.message };
    // `detail` can hold a URL with the message text; devlog.ts drops it outside full logs (plan 1.2).
    console.log(`[ti-debug] action ${JSON.stringify({ intent: p.intent, detail: err instanceof Error ? err.message : String(err) })}`);
    return { ok: false, message: SOMETHING_WRONG };
  }
}
