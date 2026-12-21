// 이벤트 계약(docs/events.md): api/events/<type>.json 스키마, examples/
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const EVENTS_DIR = join(__dirname, '../../../api/events');
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const cache = new Map<string, ReturnType<typeof ajv.compile>>();

export function validateEvent(env: { type: string }): string[] {
  if (!cache.has(env.type))
    cache.set(env.type, ajv.compile(JSON.parse(readFileSync(join(EVENTS_DIR, `${env.type}.json`), 'utf8'))));
  const v = cache.get(env.type)!;
  return v(env) ? [] : (v.errors ?? []).map((e) => `${env.type} ${e.instancePath} ${e.message}`);
}

export function examples(): Record<string, any> {
  const dir = join(EVENTS_DIR, 'examples');
  return Object.fromEntries(
    readdirSync(dir).map((f) => [f.replace(/\.json$/, ''), JSON.parse(readFileSync(join(dir, f), 'utf8'))]),
  );
}
