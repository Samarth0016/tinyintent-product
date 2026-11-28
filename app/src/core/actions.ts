import { Linking, PermissionsAndroid } from 'react-native';
import Actions from '../../modules/tinyintent-actions';
import { CAL_DAY, formatDuration, formatWhen, hm, reminderStart } from './time';
import type { Parsed } from './validate';

// The dispatcher: one handler per intent (SRS section 7). Ported from research tinyintent/app/src/actions.ts.
// Messages, calls and reminders stop at the system composer / dialer / editor (FR-22).
// M0 keeps the research messages; M1 gives every handler a result card and every failure an authored sentence.

/** Logged as-is in `[tinyintent] action {...}` (FR-41): keep exactly these two fields. */
export type ActionResult = { ok: boolean; message: string };
type E = Record<string, any>;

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

async function lookupNumber(name: string): Promise<{ name: string; number: string } | null> {
  const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CONTACTS);
  if (granted !== PermissionsAndroid.RESULTS.GRANTED) return null;
  return Actions.findContact(name);
}

function waNumber(number: string): string {
  const digits = number.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  const local = digits.replace(/^0+/, '');
  return local.length === 10 ? DEFAULT_COUNTRY_CODE + local : local;
}

const handlers: Record<string, (e: E) => Promise<string>> = {
  async set_timer(e) {
    Actions.setTimer(e.duration_seconds, e.label ?? null, true);
    return `Timer started: ${formatDuration(e.duration_seconds)}`;
  },
  async set_alarm(e) {
    const [h, m] = hm(e.time);
    const days = Array.isArray(e.days) ? e.days.map((d: string) => CAL_DAY[d]) : null;
    Actions.setAlarm(h, m, e.label ?? null, days, true);
    return `Alarm set for ${e.time}${days ? ` on ${e.days.join(', ')}` : ''}`;
  },
  async create_reminder(e) {
    const { begin, allDay } = reminderStart(e);
    Actions.insertCalendarEvent(e.text, begin.getTime(), allDay);
    return `Calendar opened: "${e.text}" at ${formatWhen(begin)} - tap Save`;
  },
  async send_message(e) {
    const c = await lookupNumber(e.contact);
    const body = encodeURIComponent(e.text);
    if (e.app === 'whatsapp') {
      if (!c) throw new Error(`Contact "${e.contact}" not found`);
      Actions.openUrl(`https://wa.me/${waNumber(c.number)}?text=${body}`, 'com.whatsapp');
      return `WhatsApp draft to ${c.name} - tap Send`;
    }
    await Linking.openURL(`smsto:${c ? encodeURIComponent(c.number) : ''}?body=${body}`);
    return c ? `SMS draft to ${c.name} - tap Send` : `Contact "${e.contact}" not found - SMS draft opened without recipient`;
  },
  async call_contact(e) {
    const c = await lookupNumber(e.contact);
    if (!c) throw new Error(`Contact "${e.contact}" not found`);
    await Linking.openURL(`tel:${encodeURIComponent(c.number)}`);
    return `Dialer opened for ${c.name} - tap Call`;
  },
  async play_media(e) {
    const q = encodeURIComponent(e.query);
    const via =
      e.app === 'spotify'
        ? Actions.openUrl(`spotify:search:${q}`, 'com.spotify.music')
        : Actions.openUrl(`https://www.youtube.com/results?search_query=${q}`, 'com.google.android.youtube');
    return `Searching ${e.app ?? 'youtube'} for "${e.query}"${via ? '' : ' (browser)'}`;
  },
  async open_app(e) {
    const name = String(e.app).toLowerCase().trim();
    const label = Actions.launchApp(APP_ALIASES[name] ?? name);
    if (!label) throw new Error(`No installed app matches "${e.app}"`);
    return `Opened ${label}`;
  },
  async flashlight(e) {
    Actions.setTorch(e.state === 'on');
    return `Flashlight ${e.state}`;
  },
  async set_volume(e) {
    const pct = Actions.setVolume(e.action, e.level ?? 50);
    return `Media volume ${e.action} -> ${pct}%`;
  },
  async open_setting(e) {
    try {
      Actions.openSettings(SETTINGS[e.setting]);
    } catch {
      Actions.openSettings('android.settings.SETTINGS');
    }
    return `Opened ${e.setting.replace('_', ' ')} settings`;
  },
  async web_search(e) {
    await Linking.openURL(`https://www.google.com/search?q=${encodeURIComponent(e.query)}`);
    return `Searching the web for "${e.query}"`;
  },
  async navigate(e) {
    const mode = NAV_MODES.has(e.mode) ? `&travelmode=${e.mode}` : '';
    const via = Actions.openUrl(
      `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(e.destination)}${mode}`,
      'com.google.android.apps.maps',
    );
    return `Directions to ${e.destination}${e.mode ? ` (${e.mode})` : ''}${via ? '' : ' (browser)'}`;
  },
  async add_note(e) {
    const path = Actions.writeFile('notes.txt', `${new Date().toISOString()}\t${e.text}\n`, true);
    return `Note saved to ${path.split('/').slice(-1)[0]}`;
  },
  async unknown(e) {
    return `Not sure how to do that (${e.reason})`;
  },
};

/** Runs the handler for an already-validated parse. Never throws. */
export async function execute(p: Parsed): Promise<ActionResult> {
  try {
    return { ok: true, message: await handlers[p.intent](p.entities) };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
