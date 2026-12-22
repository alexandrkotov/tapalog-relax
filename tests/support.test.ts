// T11 (R28): nothing without a link; with one, a single invitation at the
// first opening after the 30th finished session.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { INVITE_AFTER, Support, supportLink } from '../src/model/support.ts';

const LINK = 'https://pay.example/test';
const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const finish = (store: ReturnType<typeof memory>, n: number, link: string | null = LINK) => { for (let i = 0; i < n; i++) new Support(store, link).finished(); };

describe('T11: supporting the project', () => {
  test('29 — no, 30 — once, 31 — not again', () => {
    const store = memory();
    finish(store, INVITE_AFTER - 1);
    expect(new Support(store, LINK).invite()).toBe(false);
    finish(store, 1);
    expect(new Support(store, LINK).invite()).toBe(true);
    expect(new Support(store, LINK).invite()).toBe(false);
    finish(store, 1);
    expect(new Support(store, LINK).invite()).toBe(false);
  });
  test('without a link never; the link added later finds the count', () => {
    const store = memory();
    finish(store, 40, null);
    expect(new Support(store, null).invite()).toBe(false);
    expect(new Support(store, LINK).invite()).toBe(true);
  });
  test('only an https link counts; the project has none now', () => {
    for (const bad of [undefined, '', 'pay', 'http://pay.example', 'javascript:alert(1)']) expect(supportLink(bad)).toBeNull();
    expect(supportLink(LINK)).toBe(LINK);
    expect(readFileSync(new URL('../index.html', import.meta.url), 'utf8')).toContain('<meta name="support-link" content="">');
  });
  test('spoiled data does not stop the app', () => {
    for (const bad of ['', 'x', 'null', '[]', '{"count":"40"}', '{"count":-1}']) {
      const store = memory(); store.setItem('tr.support', bad);
      expect(new Support(store, LINK).invite()).toBe(false);
    }
  });
});
