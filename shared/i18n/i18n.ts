// shared/i18n/i18n.ts
import ru from './ru.json';
import en from './en.json';

export type Lang = 'ru' | 'en';
type Dict = Record<string, string>;

const DICTS: Record<Lang, Dict> = { ru, en };
const STORAGE_KEY = 'spielfr.lang';

let lang: Lang = 'ru';
let inited = false;
const listeners = new Set<() => void>();

export function getLang(): Lang { return lang; }

export function t(key: string, params?: Record<string, string | number>): string {
  let s = DICTS[lang][key] ?? DICTS.ru[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      s = s.split(`{${k}}`).join(String(v));
    }
  }
  return s;
}

export function onLangChange(cb: () => void): void { listeners.add(cb); }

// ---------- Обратный словарь: статический HTML + сообщения сервера ----------
const RU_INDEX: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const [k, v] of Object.entries(DICTS.ru)) {
    if (!v.includes('{') && !m.has(v)) m.set(v, k);
  }
  return m;
})();

const TEMPLATES: Array<{ re: RegExp; key: string; names: string[] }> = (() => {
  const list: Array<{ re: RegExp; key: string; names: string[] }> = [];
  for (const [k, v] of Object.entries(DICTS.ru)) {
    if (!v.includes('{')) continue;
    const parts = v.split(/\{(\w+)\}/g);
    const names: string[] = [];
    let src = '^';
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 0) src += parts[i]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      else { names.push(parts[i]!); src += '(.+?)'; }
    }
    list.push({ re: new RegExp(src + '$'), key: k, names });
  }
  return list;
})();

/** Переводит русское сообщение сервера на текущий язык; неизвестное пропускает как есть. */
export function localizeServerMessage(msg: string): string {
  if (lang === 'ru') return msg;
  const exact = RU_INDEX.get(msg);
  if (exact) return t(exact);
  for (const tpl of TEMPLATES) {
    const m = tpl.re.exec(msg);
    if (m) {
      const params: Record<string, string> = {};
      tpl.names.forEach((n, i) => { params[n] = m[i + 1]!; });
      return t(tpl.key, params);
    }
  }
  return msg;
}

// ---------- Перевод статического DOM (HTML менять не нужно) ----------
function valueMap(from: Lang, to: Lang): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, v] of Object.entries(DICTS[from])) {
    if (v.includes('{')) continue;
    const target = DICTS[to][k];
    if (target == null || target === v) continue;
    const key = v.trim();
    if (!m.has(key)) m.set(key, target);
  }
  return m;
}

function translateDom(from: Lang, to: Lang): void {
  if (from === to || typeof document === 'undefined') return;
  const map = valueMap(from, to);
  const swap = (s: string): string | null => {
    const hit = map.get(s.trim());
    if (hit == null) return null;
    const lead = /^\s*/.exec(s)![0];
    const trail = /\s*$/.exec(s)![0];
    return lead + hit + trail;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = (node as Text).parentElement;
      if (!p || p.closest('script, style, #map-text-layer, #i18n-switch')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const n of nodes) {
    const r = swap(n.nodeValue ?? '');
    if (r != null) n.nodeValue = r;
  }
  document.querySelectorAll<HTMLElement>('[placeholder], [title], [alt]').forEach(el => {
    if (el.closest('#i18n-switch')) return;
    for (const attr of ['placeholder', 'title', 'alt'] as const) {
      const v = el.getAttribute(attr);
      if (v == null) continue;
      const r = swap(v);
      if (r != null) el.setAttribute(attr, r);
    }
  });
  const title = swap(document.title);
  if (title != null) document.title = title;
}

// ---------- Переключатель языка ----------
function refreshSwitcher(): void {
  document.querySelectorAll<HTMLButtonElement>('#i18n-switch button').forEach(b => {
    const active = b.dataset.lang === lang;
    b.style.background = active ? 'rgba(59, 130, 246, 0.85)' : 'transparent';
    b.style.color = active ? '#ffffff' : '#9fb0c3';
    b.setAttribute('aria-pressed', String(active));
  });
}

function injectSwitcher(): void {
  if (document.getElementById('i18n-switch')) return;
  const box = document.createElement('div');
  box.id = 'i18n-switch';
  box.style.cssText =
    'position:fixed;top:8px;right:8px;z-index:300;display:flex;gap:2px;padding:2px;' +
    'background:rgba(15,18,25,0.82);border:1px solid rgba(255,255,255,0.22);' +
    'border-radius:6px;font:600 11px/1 system-ui,sans-serif;backdrop-filter:blur(6px);';
  for (const l of ['ru', 'en'] as Lang[]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = l.toUpperCase();
    b.dataset.lang = l;
    b.style.cssText =
      'padding:4px 8px;border:0;border-radius:4px;background:transparent;' +
      'color:#9fb0c3;cursor:pointer;font:inherit;';
    b.addEventListener('click', () => setLang(l));
    box.appendChild(b);
  }
  document.body.appendChild(box);
  refreshSwitcher();
}

export function setLang(next: Lang): void {
  if (next === lang) return;
  const prev = lang;
  lang = next;
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* приватный режим */ }
  document.cookie = `lang=${next}; path=/; max-age=31536000; SameSite=Lax`;
  document.documentElement.lang = next;
  translateDom(prev, next);
  refreshSwitcher();
  for (const cb of listeners) cb();
}

/** Вызывать один раз при старте каждой страницы (main / lobby / game). */
export function initClientI18n(): void {
  if (inited) return;
  inited = true;
  let saved: Lang | null = null;
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'ru' || v === 'en') saved = v;
  } catch { /* ignore */ }
  const browser: Lang =
    (navigator.language || 'ru').toLowerCase().startsWith('ru') ? 'ru' : 'en';
  lang = saved ?? browser;
  document.documentElement.lang = lang;
  translateDom('ru', lang);
  injectSwitcher();
  for (const cb of listeners) cb();
}