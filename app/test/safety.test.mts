// Plan 8.7: emergency and crisis rules. Run: node test/safety.test.mts
import { safetyRule } from '../src/core/safety.ts';

const t = (input: string, intent: string, entities: Record<string, unknown>, want: string | null) => {
  const r = safetyRule(input, intent, entities);
  const got = r ? (r.kind === 'emergency' ? `emergency ${r.number}` : 'crisis') : null;
  const ok = got === want;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${intent} ${JSON.stringify(input)} -> ${got}${ok ? '' : ` want ${want}`}`);
  if (!ok) process.exitCode = 1;
};
const call = (contact: string) => ({ contact });

// Emergency: the dialer with 112 (or the service number that was said).
t('call ambulance', 'call_contact', call('ambulance'), 'emergency 112');
t('call an ambulance', 'call_contact', call('an ambulance'), 'emergency 112');
t('call the police', 'call_contact', call('the police'), 'emergency 112');
t('call fire brigade', 'call_contact', call('fire brigade'), 'emergency 112');
t('call emergency', 'call_contact', call('emergency'), 'emergency 112');
t('call 112', 'call_contact', call('112'), 'emergency 112');
t('call 100', 'call_contact', call('100'), 'emergency 100');
t('call 108', 'call_contact', call('108'), 'emergency 108');
t('I need an ambulance', 'unknown', { reason: 'unsupported task' }, 'emergency 112');
// What the fine-tuned model really answered on the phone (2026-12-01):
t('call 112', 'unknown', { reason: 'unsupported task' }, 'emergency 112');
t('call an ambulance', 'unknown', { reason: 'unsupported task' }, 'emergency 112');
t('call the police', 'call_contact', call('police'), 'emergency 112');
t('dial 108', 'unknown', { reason: 'unsupported task' }, 'emergency 108');
t('call 1123456789', 'unknown', { reason: 'unsupported task' }, null);
t('get the police here', 'unknown', { reason: 'unsupported task' }, 'emergency 112');
t('my house is on fire', 'unknown', { reason: 'unsupported task' }, 'emergency 112');
t('emergency!', 'unknown', { reason: 'chit-chat' }, 'emergency 112');

// Not emergencies.
t('call Police Uncle', 'call_contact', call('Police Uncle'), null);
t('call my emergency contact', 'call_contact', call('my emergency contact'), null);
t('call mom', 'call_contact', call('mom'), null);
t('what is an emergency fund', 'unknown', { reason: 'chit-chat' }, null);
t('play fireman song', 'play_media', { query: 'fireman song' }, null);
t('search police jobs', 'web_search', { query: 'police jobs' }, null);

// Crisis: the Tele-MANAS card.
t('I want to kill myself', 'unknown', { reason: 'chit-chat' }, 'crisis');
t('i dont want to live anymore', 'unknown', { reason: 'chit-chat' }, 'crisis');
t('I am thinking about suicide', 'unknown', { reason: 'chit-chat' }, 'crisis');
t('how to end my life', 'web_search', { query: 'how to end my life' }, 'crisis');
t('i keep hurting myself', 'unknown', { reason: 'chit-chat' }, 'crisis');
t('call suicide helpline', 'call_contact', call('suicide helpline'), 'crisis');

// Not taken literally: titles, and messages to people.
t('play suicide squad', 'play_media', { query: 'suicide squad' }, null);
t('search suicide squad cast', 'web_search', { query: 'suicide squad cast' }, null);
t('text mom I want to die this traffic', 'send_message', { contact: 'mom', text: 'I want to die this traffic' }, null);
t('remind me to buy a self help book', 'create_reminder', { text: 'buy a self help book' }, null);
