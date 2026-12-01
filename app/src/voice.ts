import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule as ASR, type ExpoSpeechRecognitionErrorCode } from 'expo-speech-recognition';
import { Platform } from 'react-native';
import Actions from '../modules/tinyintent-actions';

// Voice in and out, on the phone only.
//
// FR-10: speech recognition never touches the network, with no fallback. Two ways qualify:
//  1. A recognizer service addressed by package that has no INTERNET permission (checked at runtime), so it cannot
//     send audio anywhere. On Google phones that is Android System Intelligence (com.google.android.as). Preferred:
//     on the A32 the strict on-device API below opened the mic but always heard "no speech" (2026-11-28).
//  2. Android 13+ (API 33) `requiresOnDeviceRecognition`, which uses SpeechRecognizer.createOnDeviceSpeechRecognizer.
//     Below API 33 that flag silently falls back to the default recognizer, which may use the network.
// Neither available: voice is off and the user types.
//
// FR-24: answers are spoken only with a voice Android reports as installed and needing no network.

export type VoiceState =
  | { kind: 'checking' }
  | { kind: 'ready'; lang: string; service: string | null; installed: string[] }
  | { kind: 'needs-pack'; lang: string; service: string | null; installed: string[] } // FR-11: offline pack missing
  | { kind: 'unsupported'; why: string };

const PREFERRED = ['en-in', 'en-us'];
const norm = (l: string) => l.replace('_', '-').toLowerCase();

/** en-IN first, then en-US, then any English locale in the list. */
function pick(locales: string[]): string | null {
  const ls = locales.map(norm);
  for (const p of PREFERRED) {
    const i = ls.indexOf(p);
    if (i >= 0) return locales[i].replace('_', '-');
  }
  const en = locales.find((l) => norm(l).startsWith('en-'));
  return en ? en.replace('_', '-') : null;
}

/** Recognizer services known to run on the phone; used only if they also lack the INTERNET permission. */
const OFFLINE_SERVICES = ['com.google.android.as'];

export async function checkVoice(): Promise<VoiceState> {
  if (Platform.OS !== 'android') return { kind: 'unsupported', why: 'Voice is not available. Typing works.' };
  const services = ASR.getSpeechRecognitionServices();
  const service = OFFLINE_SERVICES.find((p) => services.includes(p) && Actions.lacksInternet(p)) ?? null;
  const strictApi = (Platform.Version as number) >= 33 && ASR.supportsOnDeviceRecognition();
  if (!service && !strictApi) {
    return { kind: 'unsupported', why: "This phone has no offline speech recognizer. Typing works." };
  }
  let locales: string[] = [];
  let installed: string[] = [];
  try {
    ({ locales, installedLocales: installed } = await ASR.getSupportedLocales(service ? { androidRecognitionServicePackage: service } : {}));
  } catch {}
  console.log(`[ti-debug] voice ${JSON.stringify({ sdk: Platform.Version, service, strictApi, installed, locales: locales.length, services })}`);
  // Some recognizers don't report installed locales; then try, and a language error at start() means the pack is missing.
  const lang = pick(installed) ?? pick(locales) ?? 'en-US';
  if (installed.length && !pick(installed)) return { kind: 'needs-pack', lang, service, installed };
  return { kind: 'ready', lang, service, installed };
}

/** FR-11: the system's one-time offline pack download. It is the only step that needs the internet, and the user starts it. */
export async function downloadPack(lang: string): Promise<{ ready: boolean; message: string }> {
  try {
    const r = await ASR.androidTriggerOfflineModelDownload({ locale: lang });
    return r.status === 'download_success'
      ? { ready: true, message: 'Offline voice is ready.' }
      : { ready: false, message: 'Follow the steps to download offline voice. Typing works meanwhile.' };
  } catch {
    return { ready: false, message: "The offline voice download didn't start. Typing works meanwhile." };
  }
}

/** FR-31: the microphone permission is asked on first voice use, not at install. */
export async function ensureMic(): Promise<boolean> {
  const p = await ASR.getPermissionsAsync();
  if (p.granted) return true;
  return (await ASR.requestPermissionsAsync()).granted;
}

/** `quiet`: the mic level never rose above silence, so the input itself is mute (e.g. a headset mic that isn't there). */
export type Heard = { text: string; asrMs: number } | { error: ExpoSpeechRecognitionErrorCode; quiet: boolean };
export type Listening = { stop(): void; done: Promise<Heard> };

/**
 * One utterance. `onPartial` gets the words as they're recognized. `asrMs` is NFR-13's first stage: from the end of
 * speech (or the stop tap) to the final text.
 */
export function listen(lang: string, service: string | null, onPartial: (text: string) => void, onLevel?: (level: number) => void): Listening {
  let maxVolume = -2; // the recognizer's input level, -2..10; below 0 is inaudible
  let speechEnd = 0;
  let finalAt = 0;
  let finalText = '';
  let partial = '';
  let settled = false;
  const subs: { remove(): void }[] = [];
  const done = new Promise<Heard>((resolve) => {
    const finish = (h: Heard) => {
      if (settled) return;
      settled = true;
      subs.forEach((s) => s.remove());
      console.log(`[ti-debug] heard ${JSON.stringify({ service, lang, maxVolume: Math.round(maxVolume * 10) / 10, ...h })}`);
      resolve(h);
    };
    subs.push(
      ASR.addListener('volumechange', (e) => {
        maxVolume = Math.max(maxVolume, e.value);
        onLevel?.(Math.max(0, Math.min(10, e.value))); // the orb follows the voice, 0–10 every 200 ms
      }),
    );
    subs.push(ASR.addListener('speechend', () => (speechEnd = speechEnd || Date.now())));
    subs.push(
      ASR.addListener('result', (e) => {
        const t = e.results[0]?.transcript ?? '';
        if (e.isFinal) {
          finalText = t;
          finalAt = Date.now();
        } else partial = t;
        onPartial(t);
      }),
    );
    // Words already recognized are kept even if the recognizer errors at the very end (seen on the A32).
    const settle = (error: ExpoSpeechRecognitionErrorCode) => {
      const text = (finalText || partial).trim();
      const end = finalAt || Date.now();
      if (text && error !== 'aborted') finish({ text, asrMs: speechEnd ? end - speechEnd : 0 });
      else finish({ error, quiet: maxVolume <= 0 });
    };
    subs.push(ASR.addListener('error', (e) => settle(e.error)));
    subs.push(ASR.addListener('end', () => settle('no-speech')));
  });
  ASR.start({
    lang,
    interimResults: true,
    maxAlternatives: 1,
    continuous: false,
    // Short spoken commands, like web queries.
    androidIntentOptions: { EXTRA_LANGUAGE_MODEL: 'web_search' },
    volumeChangeEventOptions: { enabled: true, intervalMillis: 200 },
    ...(service ? { androidRecognitionServicePackage: service } : { requiresOnDeviceRecognition: true }),
  });
  return {
    stop: () => {
      speechEnd = speechEnd || Date.now();
      ASR.stop();
    },
    done,
  };
}

let chosenVoice: Speech.Voice | null | undefined; // undefined = not looked up yet, null = no local English voice

/** An installed, offline voice (as Android reports it), preferring the recognizer's language. */
async function localVoice(lang: string): Promise<Speech.Voice | null> {
  if (chosenVoice !== undefined) return chosenVoice;
  const offline = new Set((await Actions.offlineVoices()).map((v) => v.id));
  const voices = (await Speech.getAvailableVoicesAsync()).filter((v) => offline.has(v.identifier));
  const byLang = (l: string) => voices.filter((v) => norm(v.language) === l);
  const ranked = [norm(lang), ...PREFERRED].flatMap(byLang);
  const english = voices.filter((v) => norm(v.language).startsWith('en-'));
  chosenVoice = ranked.find((v) => /local/i.test(v.identifier)) ?? ranked[0] ?? english[0] ?? null;
  console.log(`[ti-debug] tts ${JSON.stringify({ voice: chosenVoice?.identifier ?? null, offline: voices.map((v) => v.identifier) })}`);
  return chosenVoice;
}

/** FR-24: speak a result. Says nothing rather than use a network voice. `onSpeaking` drives the orb's Speaking mood. */
export async function speak(text: string, lang: string, onSpeaking?: (on: boolean) => void) {
  const v = await localVoice(lang);
  if (!v) return;
  Speech.stop();
  const off = () => onSpeaking?.(false);
  Speech.speak(text, { language: v.language, voice: v.identifier, onStart: () => onSpeaking?.(true), onDone: off, onStopped: off, onError: off });
}

export const stopSpeaking = () => Speech.stop();
