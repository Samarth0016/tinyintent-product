import { Linking, PermissionsAndroid } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import { matchContacts, type Contact } from './contacts';
import { CAL_DAY, clockTime, dayPhrase, hm, reminderStart, repeatPhrase, spokenDuration } from './time';
import type { Parsed } from './validate';

// The dispatcher: one handler per intent (SRS section 7). Started from research tinyintent/app/src/actions.ts.
// Each handler does the action and returns the sentence the user reads (and hears, FR-24) plus the values its result
// card shows (FR-20). Messages, calls and reminders stop at the system composer / dialer / editor (FR-22).

/**
 * `view` holds the resolved values (contact found, start time, volume reached) for the result card.
 * `choices`: several contacts matched (FR-25); nothing was done yet, and the user's pick goes back into `execute`.
 */
export type ActionResult = { ok: boolean; message: string; view?: View; choices?: Contact[] };
export type View = Record<string, string | number | boolean | null | undefined>;
type E = Record<string, any>;
type Done = { message: string; view?: View };

/** A failure with a sentence written for the user (NFR-11). Anything else thrown is a bug and gets the generic one. */
export class Sorry extends Error {}
/** Several contacts fit the name; ask instead of guessing (FR-25). */
class Choose {
  constructor(readonly name: string, readonly choices: Contact[]) {}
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
 */
async function contactFor(name: string, pick?: Contact): Promise<Contact | null> {
  if (pick) return pick;
  if (PHONE_NUMBER.test(name)) return { name, number: name.replace(/[^\d+]/g, '') };
  const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CONTACTS);
  if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Sorry(`I need contacts access to find ${name}. You can also say the number.`);
  }
  const found = matchContacts(name, await Actions.allContacts());
  if (found.length > 1) throw new Choose(name, found);
  return found[0] ?? null;
}

function waNumber(number: string): string {
  const digits = number.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  const local = digits.replace(/^0+/, '');
  return local.length === 10 ? DEFAULT_COUNTRY_CODE + local : local;
}

const handlers: Record<string, (e: E, pick?: Contact) => Promise<Done>> = {
  async set_timer(e) {
    Actions.setTimer(e.duration_seconds, e.label ?? null, true);
    return { message: `Timer set for ${spokenDuration(e.duration_seconds)}.` };
  },
  async set_alarm(e) {
    const [h, m] = hm(e.time);
    const days = Array.isArray(e.days) ? e.days.map((d: string) => CAL_DAY[d]) : null;
    Actions.setAlarm(h, m, e.label ?? null, days, true);
    const repeat = repeatPhrase(e.days);
    return { message: `Alarm set for ${clockTime(h, m)}${repeat ? ` ${repeat}` : ''}.`, view: { clock: clockTime(h, m), repeat } };
  },
  async create_reminder(e) {
    const { begin, allDay } = reminderStart(e);
    Actions.insertCalendarEvent(e.text, begin.getTime(), allDay);
    const when = allDay ? dayPhrase(begin) : `${dayPhrase(begin)} at ${clockTime(begin.getHours(), begin.getMinutes())}`;
    return { message: `Reminder ready for ${when}. Tap Save to keep it.`, view: { when } };
  },
  async send_message(e, pick) {
    const c = await contactFor(e.contact, pick);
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
  async call_contact(e, pick) {
    const c = await contactFor(e.contact, pick);
    if (!c) throw new Sorry(`I couldn't find ${e.contact} in your contacts.`);
    await Linking.openURL(`tel:${encodeURIComponent(c.number)}`);
    return { message: `Ready to call ${c.name}. Tap Call.`, view: { to: c.name, number: c.number } };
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

/** Runs the handler for an already-validated parse; `pick` is the contact chosen from a picker. Never throws. */
export async function execute(p: Parsed, pick?: Contact): Promise<ActionResult> {
  try {
    const done = await handlers[p.intent](p.entities, pick);
    return { ok: true, ...done };
  } catch (err) {
    if (err instanceof Choose) return { ok: true, message: `Which ${err.name}?`, choices: err.choices };
    if (err instanceof Sorry) return { ok: false, message: err.message };
    console.log(`[ti-debug] action ${p.intent} threw: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, message: SOMETHING_WRONG };
  }
}
