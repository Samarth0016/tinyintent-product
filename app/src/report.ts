import { Alert, Share } from 'react-native';
import Actions from '../modules/tinyintent-actions';
import app from '../app.json';
import { findModel } from './core/models';
import type { RunResult } from './core/pipeline';
import { getSettings } from './store';

// RELEASE_PLAN.md Phase 8.8: "Wrong result?" under every card. The command and what the model understood are saved to
// wrong-results.jsonl in the app's own folder, on this phone only. Sharing is the user's own choice, through Android's
// share sheet; the app sends nothing. The file feeds the real-user test set (SRS section 8.1) when someone hands it
// over, and covers Play's expectation that users can flag AI output from inside the app.

const FILE = 'wrong-results.jsonl';

function save(r: RunResult): string {
  const model = findModel(getSettings().model);
  const understood = r.parse.parsed ?? r.parse.text;
  const row = { at: new Date().toISOString(), input: r.input, understood, retried: !!r.parse.retried, model: `${model.id} ${model.version ?? ''}`.trim(), app: app.expo.version };
  Actions.writeFile(FILE, `${JSON.stringify(row)}\n`, true);
  console.log(`[ti-stage] report ${JSON.stringify({ intent: r.parse.parsed?.intent ?? null })}`);
  return `TinyIntent got this wrong\nI said: ${r.input}\nIt understood: ${JSON.stringify(understood)}\nApp ${row.app}, model ${row.model}`;
}

export function reportWrong(r: RunResult) {
  Alert.alert('Report a wrong result', `This saves “${r.input}” and what TinyIntent understood, on this phone only. You choose whether to share it.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Save', onPress: () => void save(r) },
    { text: 'Save and share', onPress: () => void Share.share({ message: save(r) }).catch(() => undefined) },
  ]);
}
