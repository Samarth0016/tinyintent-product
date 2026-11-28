import spec from '../generated/intents.json';

type EntitySpec = {
  type: 'integer' | 'time' | 'enum' | 'array' | 'string';
  required?: boolean;
  minimum?: number;
  maximum?: number;
  values?: string[];
  items?: string[];
};
export type Parsed = { intent: string; entities: Record<string, unknown> };

const INTENTS = spec.intents as Record<string, { entities: Record<string, EntitySpec> }>;
export const INTENT_NAMES = Object.keys(INTENTS);
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const MAX_STR = 100;

/** Pull the first balanced {...} object out of model text (free mode may wrap it in prose/code fences). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  if (start < 0) return undefined;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Mirrors schema/build.py validate(): returns a list of violations (empty = valid). */
export function validate(obj: unknown): string[] {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return ['not an object'];
  const o = obj as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (keys !== 'entities,intent') return ['top level must be {intent, entities}'];
  const it = INTENTS[o.intent as string];
  if (!it) return [`unknown intent ${JSON.stringify(o.intent)}`];
  const ents = o.entities;
  if (!ents || typeof ents !== 'object' || Array.isArray(ents)) return ['entities must be an object'];
  const errs: string[] = [];
  for (const [k, v] of Object.entries(ents)) {
    const e = it.entities[k];
    if (!e) {
      errs.push(`unexpected entity ${k}`);
      continue;
    }
    const ok =
      e.type === 'integer'
        ? Number.isInteger(v) && (v as number) >= e.minimum! && (v as number) <= e.maximum!
        : e.type === 'time'
          ? typeof v === 'string' && TIME_RE.test(v)
          : e.type === 'enum'
            ? e.values!.includes(v as string)
            : e.type === 'array'
              ? Array.isArray(v) && v.length > 0 && v.every((x) => e.items!.includes(x))
              : typeof v === 'string' && v.length > 0 && v.length <= MAX_STR;
    if (!ok) errs.push(`bad value for ${k}: ${JSON.stringify(v)}`);
  }
  for (const [k, e] of Object.entries(it.entities)) if (e.required && !(k in ents)) errs.push(`missing ${k}`);
  return errs;
}
