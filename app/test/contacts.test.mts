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
