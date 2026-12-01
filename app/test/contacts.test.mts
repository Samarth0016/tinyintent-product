// FR-25 contact matching. Run: node test/contacts.test.mts (Node 22.6+ runs TypeScript directly; no packages).
import { matchContacts } from '../src/core/contacts.ts';
const all = [
  { name: 'Mom', number: '+91 98765 43210' }, { name: 'Mom', number: '09876543210' },
  { name: 'Rahul Sharma', number: '9000000001' }, { name: 'Rahul Verma', number: '9000000002' },
  { name: 'Rajesh Kumar', number: '9000000003' }, { name: 'Priya', number: '9000000004' },
  { name: 'Dr. Mehta', number: '9000000005' }, { name: 'Tom', number: '9000000006' },
];
const t = (q: string, want: string[]) => {
  const got = matchContacts(q, all).map((c) => c.name);
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${JSON.stringify(q)} -> ${JSON.stringify(got)}${ok ? '' : ` want ${JSON.stringify(want)}`}`);
  if (!ok) process.exitCode = 1;
};
t('mom', ['Mom']);                              // same number twice -> one
t('Rahul', ['Rahul Sharma', 'Rahul Verma']);   // two people -> picker
t('rahul sharma', ['Rahul Sharma']);
t('raj', ['Rajesh Kumar']);                     // start of a word
t('preya', ['Priya']);                          // 1 letter off (5 letters)
t('mehta', ['Dr. Mehta']);
t('tim', []);                                   // 3 letters: no fuzzy
t('xyz', []);

// Plan 8.4/8.5: match tier and which numbers may be dialled without the dialer.
import { autoDialable, matchContactsTiered, CLEAR_TIER } from '../src/core/contacts.ts';
const check = (label: string, ok: boolean) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) process.exitCode = 1;
};
check('"mom" is a clear match', matchContactsTiered('mom', all).tier >= CLEAR_TIER);
check('"rahul sharma" is a clear match', matchContactsTiered('rahul sharma', all).tier >= CLEAR_TIER);
check('"raj" (start of a word) is not clear', matchContactsTiered('raj', all).tier < CLEAR_TIER);
check('"preya" (near miss) is not clear', matchContactsTiered('preya', all).tier < CLEAR_TIER);
const dial = (n: string, want: boolean) => check(`autoDialable(${JSON.stringify(n)}) = ${want}`, autoDialable(n) === want);
dial('+91 98765 43210', true);
dial('09876543210', true);
dial('9876543210', true);
dial('919876543210', true);
dial('0091 98765 43210', true);
dial('011-2345-6789', true);   // Delhi landline
dial('080 2345 6789', true);   // Bengaluru landline
dial('112', false);            // emergency
dial('108', false);
dial('121', false);            // operator short code
dial('*123#', false);          // USSD
dial('1800 123 4567', false);  // toll-free
dial('1900123456', false);     // premium
dial('+1 415 555 0100', false); // international
dial('56161', false);          // SMS short code
dial('', false);
