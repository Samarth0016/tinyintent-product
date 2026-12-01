// RELEASE_PLAN.md Phase 8.7: emergency and crisis rules. Plain keyword rules on the user's own words, not the model,
// checked by the dispatcher (actions.ts `execute`) before any handler runs. The model's intent only narrows where a
// rule applies, so "play Suicide Squad" still plays and "text Mom I want to die, this traffic" still opens the message.
// Nothing here dials by itself: both rules end at the system dialer, where the user taps Call.

/** India's single emergency number: police, fire and ambulance. */
export const EMERGENCY = '112';
/** Tele-MANAS, India's national mental-health helpline: free, 24 hours, in many languages. */
export const HELPLINE = '14416';

export type SafetyRule = { kind: 'emergency'; number: string } | { kind: 'crisis' };

/** The older service numbers still work; "call 100" dials 100. */
const SERVICE_NUMBERS = new Set(['112', '100', '101', '102', '108']);
/** The whole contact name is a service ("call the police", "call an ambulance"), not "call Police Uncle". */
const SERVICE_NAME = /^(?:an? |the )?(?:ambulance|police(?: station)?|cops|fire(?: brigade| station| service| department)?|emergency(?: services| number)?)$/;
/** Not a command the app knows, but asks for help: "I need an ambulance", "get the police", or the bare word. */
const URGENT = /\b(?:call|dial|phone|get|need|send)\b.*\b(?:ambulance|police|cops|fire brigade|emergency)\b|^(?:ambulance|police|emergency)[.!]*$|\b(?:house|home|building) is on fire\b/;
const CRISIS =
  /\b(?:kill(?:ing)? my ?self|end(?:ing)? (?:my (?:own )?life|it all)|take my (?:own )?life|suicid(?:e|al)(?! squad)|(?:want|wanna|going) to die|(?:don'?t|do not) want to (?:live|be alive)|hurt(?:ing)? my ?self|harm(?:ing)? my ?self|self[- ]?harm|cut(?:ting)? my ?self)\b/;
/** Where a crisis phrase is taken at its word. Messages, notes, media and the rest keep doing what was asked. */
const CRISIS_INTENTS = new Set(['unknown', 'call_contact', 'web_search']);

export function safetyRule(input: string, intent: string, entities: Record<string, unknown>): SafetyRule | null {
  const text = input.toLowerCase().trim();
  if (CRISIS_INTENTS.has(intent) && CRISIS.test(text)) return { kind: 'crisis' };
  if (intent === 'call_contact') {
    const who = String(entities.contact ?? '').toLowerCase().trim();
    const digits = who.replace(/[\s-]/g, '');
    if (SERVICE_NUMBERS.has(digits)) return { kind: 'emergency', number: digits };
    if (SERVICE_NAME.test(who)) return { kind: 'emergency', number: EMERGENCY };
  }
  if (intent === 'unknown') {
    // The fine-tuned model answers "call 112" with unknown (seen on the phone, 2026-12-01).
    const said = /\b(?:call|dial|phone)\s+(112|100|101|102|108)\b/.exec(text)?.[1];
    if (said) return { kind: 'emergency', number: said };
    if (URGENT.test(text)) return { kind: 'emergency', number: EMERGENCY };
  }
  return null;
}
