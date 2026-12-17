import { resolve } from 'node:path';
import { createStore } from './store.mjs';
const key = Symbol.for('pro-chamgyeon.local-store');
export function getStore() {
  if (!globalThis[key]) globalThis[key] = createStore(resolve(process.env.CHAMGYEON_DB || './data/workspace.sqlite'));
  return globalThis[key];
}
