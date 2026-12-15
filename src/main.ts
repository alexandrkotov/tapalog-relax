// Tapalog Relax · P1 audio player for the iPhone lock-screen test.
import './ui/styles.css';
import { AudioEngine, type OutputMode } from './audio/engine.ts';
import { FADE_TYPES, fadeCurve, gainAt, makePlan, type FadeType, type Plan } from './audio/envelope.ts';
import { Journal } from './platform/journal.ts';
import { setupOffline, type OfflineState } from './platform/offline.ts';
import { deviceFacts, standalone, watchPlatform } from './platform/platform.ts';
import { Session } from './session/session.ts';
import { anyAudible, CHANNELS, DURATIONS, loadSettings, saveSettings, type ChannelId, type Settings } from './session/settings.ts';
import { $, clock, escape, h } from './ui/dom.ts';
import { SCENE } from './ui/scene.ts';

declare const __BUILD__: string;
export const BUILD = __BUILD__;

const store = localStorage;
const journal = new Journal(store);
const settings: Settings = loadSettings(store);
const params = new URLSearchParams(location.search);
const speed = Math.max(1, Math.min(240, Number(params.get('speed')) || 1));
const engine = new AudioEngine(settings.outputMode);
const session = new Session(engine, journal, store, () => settings, speed);

journal.add('app-open', { build: BUILD, speed, ...deviceFacts() });
engine.on(m => session.handle(m));
watchPlatform(journal, session);

const NAMES: Record<ChannelId, string> = { forest: 'Лес', rain: 'Дождь', ocean: 'Прибой' };
const NOTES: Record<ChannelId, string> = {
  forest: 'Greenfield Park, запись с опушки, CC0',
  rain: 'Синтез P0: лёгкие капли по листве',
  ocean: 'Синтез P0: волна каждые 12–16 с',
};
const FADE_NAMES: Record<FadeType, string> = { uniform: 'Равномерное', fast: 'Быстрое в начале', soft: 'Мягкое' };
const STATE_NAMES: Record<string, string> = {
  ready: 'Готово к запуску', preparing: 'Подготовка звука…', playing: 'Сейчас играет', paused: 'Пауза',
  interrupted: 'Прервано системой', ended: 'Сеанс завершён', error: 'Ошибка',
};
type Tab = 'mixer' | 'timer' | 'check';
let tab: Tab = 'mixer';
let offline: OfflineState = 'checking';
let offlineDetail = '';
let applyUpdate: (() => void) | null = null;
let pcAvailable = false;

const save = () => saveSettings(store, settings);
const sessionPlan = (): Plan => session.plan && session.active ? session.plan : session.state === 'ended' && session.plan ? session.plan
  : makePlan(settings.minutes * 60, { attack: settings.attack, fade: settings.fade, type: settings.fadeType });

// ---------- static frame ----------
const app = $('#app');
app.innerHTML = `
<header class="between"><strong>Tapalog <span>Relax</span></strong>
 <span class="row"><span class="chip" id="build"></span><span class="chip" id="offline"></span></span></header>
<div id="notices"></div>
${SCENE}
<section class="hero" aria-live="polite"><small id="state"></small><div class="time" id="time">60:00</div><p id="sub"></p></section>
<div class="transport">
 <button id="stop" aria-label="Завершить сеанс">Завершить</button>
 <button id="play" class="play">Начать</button>
 <button id="extend" aria-label="Добавить 15 минут">+15 мин</button>
</div>
<svg class="graph" id="graph" viewBox="0 0 300 64" preserveAspectRatio="none" aria-hidden="true"></svg>
<div class="legend"><span>0:00</span><span id="fadeAt"></span><span id="endAt"></span></div>
<nav class="tabs" role="tablist">
 <button role="tab" data-tab="mixer">Микшер</button><button role="tab" data-tab="timer">Таймер</button><button role="tab" data-tab="check">Проверка</button>
</nav>
<section id="panel" class="panel"></section>
<footer>Сборка <span id="build2"></span> · звук только по нажатию · данные остаются на устройстве</footer>`;

$('#build').textContent = BUILD.split('-').slice(0, 2).join('-');
$('#build2').textContent = BUILD;
$('#play').onclick = () => void session.toggle();
$('#stop').onclick = () => session.stop();
$('#extend').onclick = () => session.extend();
for (const b of app.querySelectorAll<HTMLButtonElement>('[data-tab]')) b.onclick = () => { tab = b.dataset.tab as Tab; renderPanel(); };

// ---------- panels ----------
function renderPanel(): void {
  for (const b of app.querySelectorAll<HTMLButtonElement>('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  const panel = $('#panel');
  if (tab === 'mixer') panel.innerHTML = mixerHtml();
  if (tab === 'timer') panel.innerHTML = timerHtml();
  if (tab === 'check') panel.innerHTML = checkHtml();
  bindPanel();
}

function mixerHtml(): string {
  return `<div class="glass master"><span>Общая</span>
   <input type="range" id="master" min="0" max="100" value="${settings.master}" aria-label="Общая громкость"><output id="masterOut">${settings.master}%</output></div>` +
    CHANNELS.map(id => {
      const c = settings.channels[id], sel = settings.selected === id;
      return `<div class="glass track ${sel ? 'selected' : ''} ${c.on ? '' : 'off'}" data-ch="${id}">
       <div class="head">
        <button class="toggle" data-toggle="${id}" aria-pressed="${c.on}" aria-label="${NAMES[id]}: ${c.on ? 'выключить' : 'включить'}">${c.on ? '✓' : '+'}</button>
        <button class="name" data-select="${id}" aria-expanded="${sel}">${NAMES[id]}<br><span class="mini">${NOTES[id]}</span></button>
        <span class="pct" id="pct-${id}">${c.on ? c.level + '%' : 'Выкл.'}</span>
       </div>
       ${sel ? `<input type="range" min="0" max="100" value="${c.level}" data-level="${id}" aria-label="Громкость: ${NAMES[id]}">` : ''}
      </div>`;
    }).join('') +
    `<p class="mini">Ползунок открыт у выбранной карточки. Кнопка слева выключает звук и возвращает прежний уровень. Изменения слышны сразу и не трогают таймер.</p>`;
}

function curveIcon(type: FadeType): string {
  let d = '';
  for (let k = 0; k <= 30; k++) d += (k ? 'L' : 'M') + (2 + k * 1.8).toFixed(1) + ' ' + (2 + (1 - fadeCurve(type, k / 30)) * 20).toFixed(1);
  return `<svg viewBox="0 0 58 24"><path d="${d}"/></svg>`;
}

function timerHtml(): string {
  const locked = session.active;
  const auto = Math.min(30, settings.minutes / 2);
  const fades = [1, 3, 5, 10, 15, 20, 30, 45].filter(x => x < settings.minutes);
  return `<div class="glass"><p class="mini">Длительность</p><div class="seg">${DURATIONS.map(m =>
      `<button data-min="${m}" aria-pressed="${settings.minutes === m}" ${locked ? 'disabled' : ''}>${m} мин</button>`).join('')}</div></div>
   <div class="glass">
    <label class="field">Плавный вход<select id="attack" ${locked ? 'disabled' : ''}>${[5, 10, 15, 30].map(s =>
      `<option value="${s}" ${settings.attack === s ? 'selected' : ''}>${s} с</option>`).join('')}</select></label>
    <label class="field">Длительность затухания<select id="fade" ${locked ? 'disabled' : ''}>
     <option value="auto" ${settings.fade === 'auto' ? 'selected' : ''}>Авто · ${clock(auto * 60)}</option>
     ${fades.map(m => `<option value="${m}" ${settings.fade === m * 60 ? 'selected' : ''}>${m} мин</option>`).join('')}</select></label>
    <p class="mini">Тип затухания</p>
    <div class="seg curves">${FADE_TYPES.map(t =>
      `<button data-fadetype="${t}" aria-pressed="${settings.fadeType === t}" ${locked ? 'disabled' : ''}>${curveIcon(t)}${FADE_NAMES[t]}</button>`).join('')}</div>
   </div>
   <p class="mini">${locked ? 'Во время сеанса меняется только остаток: «+15 мин». Остальные параметры применятся к следующему запуску.' :
      'Таймер считает реально проигранный звук. Пауза останавливает отсчёт. «+15 мин» до затухания сдвигает его начало, во время затухания плавно приподнимает звук за 45 с и ведёт к новому окончанию.'}</p>`;
}

function checkHtml(): string {
  const i = engine.info();
  const facts: [string, string][] = [
    ['Запуск', standalone() ? 'С домашнего экрана' : 'В браузере'],
    ['Вывод звука', i.outputMode === 'direct' ? 'А · Web Audio напрямую' : 'Б · Web Audio → медиапоток'],
    ['Частота', i.sampleRate ? i.sampleRate + ' Гц' + (i.resampling ? ' (пересчёт из 22 050)' : ' (как в P0)') : 'после первого запуска'],
    ['Аудиосессия iOS', i.audioSession === 'unsupported' ? 'нет API' : i.audioSession],
    ['AudioContext', i.contextState],
    ['Офлайн', offlineText()],
    ['Лес загружен', engine.forestLoaded ? 'да' : 'ещё нет'],
  ];
  if (speed > 1) facts.unshift(['Ускорение', '×' + speed + ' — не для проверки на iPhone']);
  const entries = journal.all().slice(-60).reverse();
  return `<div class="glass"><dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${escape(v)}</dd>`).join('')}</dl></div>
   <div class="glass"><p class="mini">Вариант вывода (для сравнения под блокировкой)</p>
    <div class="seg">${(['direct', 'stream'] as OutputMode[]).map(m =>
      `<button data-mode="${m}" aria-pressed="${settings.outputMode === m}" ${session.active ? 'disabled' : ''}>${m === 'direct' ? 'А · Web Audio' : 'Б · Медиапоток'}</button>`).join('')}</div>
    <p class="mini">Смена варианта перезагружает страницу. Резерв из архитектуры — <a href="./p0/">эталон P0</a>: заранее подготовленный WAV и системный проигрыватель, до 5 минут.</p></div>
   <div class="glass"><div class="between"><p class="mini">Журнал · ${journal.all().length} записей</p></div>
    <div class="buttons">
     <button id="share">Поделиться</button><button id="download">Скачать</button>
     <button id="send" ${pcAvailable ? '' : 'hidden'}>Отправить на ПК</button><button id="copy">Скопировать</button>
     <button id="clear">Очистить</button>
    </div>
    <pre class="log" id="log">${escape(entries.map(e => line(e.ts, e.ev, e.data)).join('\n'))}</pre></div>`;
}

function line(ts: number, ev: string, data?: Record<string, unknown>): string {
  const d = new Date(ts);
  const body = data ? Object.entries(data).filter(([k]) => k !== 'ua').map(([k, v]) => k + '=' + (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(' ') : '';
  return d.toTimeString().slice(0, 8) + ' ' + ev + ' ' + body;
}

function bindPanel(): void {
  const panel = $('#panel');
  const master = panel.querySelector<HTMLInputElement>('#master');
  if (master) master.oninput = () => {
    settings.master = master.valueAsNumber;
    $('#masterOut').textContent = settings.master + '%';
    session.mixChanged();
    save();
  };
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-toggle]')) b.onclick = () => {
    const id = b.dataset.toggle as ChannelId;
    settings.channels[id].on = !settings.channels[id].on;
    settings.selected = id;
    journal.add('channel', { id, on: settings.channels[id].on, level: settings.channels[id].level });
    session.mixChanged();
    save();
    renderPanel();
    renderStatus();
  };
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-select]')) b.onclick = () => {
    settings.selected = b.dataset.select as ChannelId;
    save();
    renderPanel();
  };
  for (const r of panel.querySelectorAll<HTMLInputElement>('[data-level]')) {
    const id = r.dataset.level as ChannelId;
    r.oninput = () => {
      settings.channels[id].level = r.valueAsNumber;
      if (!settings.channels[id].on && r.valueAsNumber > 0) {
        settings.channels[id].on = true;
        const t = panel.querySelector(`[data-toggle="${id}"]`);
        t?.setAttribute('aria-pressed', 'true');
        if (t) t.textContent = '✓';
        t?.closest('.track')?.classList.remove('off');
      }
      $('#pct-' + id).textContent = settings.channels[id].level + '%';
      session.mixChanged();
      renderStatus();
    };
    // One journal entry and one save per gesture (R38 counts a drag as one action).
    r.onchange = () => {
      journal.add('level', { id, level: settings.channels[id].level });
      save();
    };
  }
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-min]')) b.onclick = () => {
    settings.minutes = Number(b.dataset.min);
    if (typeof settings.fade === 'number' && settings.fade >= settings.minutes * 60) settings.fade = 'auto';
    save(); renderPanel(); renderStatus();
  };
  const attack = panel.querySelector<HTMLSelectElement>('#attack');
  if (attack) attack.onchange = () => { settings.attack = Number(attack.value); save(); renderStatus(); };
  const fade = panel.querySelector<HTMLSelectElement>('#fade');
  if (fade) fade.onchange = () => { settings.fade = fade.value === 'auto' ? 'auto' : Number(fade.value) * 60; save(); renderStatus(); };
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-fadetype]')) b.onclick = () => {
    settings.fadeType = b.dataset.fadetype as FadeType; save(); renderPanel(); renderStatus();
  };
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-mode]')) b.onclick = () => {
    if (session.active || settings.outputMode === b.dataset.mode) return;
    settings.outputMode = b.dataset.mode as OutputMode;
    journal.add('output-mode', { mode: settings.outputMode });
    save();
    location.reload();
  };
  const exportText = () => journal.export({ build: BUILD, device: deviceFacts(), engine: engine.info(), offline, speed });
  const fileName = () => 'tapalog-relax-journal-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.json';
  const share = panel.querySelector<HTMLButtonElement>('#share');
  if (share) share.onclick = async () => {
    const file = new File([exportText()], fileName(), { type: 'application/json' });
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Журнал Tapalog Relax' });
      else await navigator.share({ title: 'Журнал Tapalog Relax', text: journal.text() });
    } catch (e) { if ((e as Error).name !== 'AbortError') notice('Поделиться не удалось: ' + (e as Error).message, 'warn'); }
  };
  const download = panel.querySelector<HTMLButtonElement>('#download');
  if (download) download.onclick = () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([exportText()], { type: 'application/json' })), download: fileName() });
    a.click();
    setTimeout(() => URL.revokeObjectURL((a as HTMLAnchorElement).href), 5000);
  };
  const send = panel.querySelector<HTMLButtonElement>('#send');
  if (send) send.onclick = async () => {
    try {
      const r = await fetch('./api/journal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: exportText() });
      notice(r.ok ? 'Журнал сохранён на ПК: ' + (await r.text()) : 'ПК ответил ошибкой ' + r.status, r.ok ? '' : 'warn');
    } catch { notice('ПК недоступен. Используй «Поделиться» или «Скачать».', 'warn'); }
  };
  const copy = panel.querySelector<HTMLButtonElement>('#copy');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(journal.text()); notice('Журнал скопирован.'); } catch { notice('Копирование недоступно.', 'warn'); }
  };
  const clear = panel.querySelector<HTMLButtonElement>('#clear');
  if (clear) clear.onclick = () => {
    if (!confirm('Очистить журнал? Сначала сохрани его, если проверка не записана.')) return;
    journal.clear();
    journal.add('journal-cleared', { build: BUILD });
    renderPanel();
  };
}

// ---------- status ----------
function offlineText(): string {
  return ({ unsupported: 'нет (нужен HTTPS)', dev: 'режим разработки', checking: 'проверка…', ready: 'готово', incomplete: 'не все файлы: ' + offlineDetail, error: 'ошибка: ' + offlineDetail } as Record<OfflineState, string>)[offline];
}

function renderStatus(): void {
  const st = session.state, plan = sessionPlan();
  const t = session.active || st === 'ended' ? session.status?.t ?? 0 : 0;
  $('#state').textContent = STATE_NAMES[st] + (speed > 1 ? ' · ×' + speed : '');
  $('#time').textContent = clock(st === 'ended' ? 0 : Math.max(0, plan.end - t));
  const play = $('#play') as HTMLButtonElement;
  play.textContent = st === 'playing' ? 'Пауза' : st === 'paused' || st === 'interrupted' ? 'Продолжить' : st === 'preparing' ? 'Загрузка…' : 'Начать';
  play.disabled = st === 'preparing' || (!session.active && !anyAudible(settings));
  ($('#stop') as HTMLButtonElement).disabled = !session.active;
  ($('#extend') as HTMLButtonElement).disabled = !(st === 'playing' || st === 'paused' || st === 'interrupted');
  let sub = '';
  if (st === 'playing' || st === 'paused' || st === 'interrupted') {
    const fadeStart = plan.ext ? plan.ext.at : plan.end - plan.fade;
    sub = t < fadeStart ? 'затухание с ' + clock(fadeStart) + ' · уровень ' + Math.round(gainAt(plan, t) * 100) + '%'
      : 'идёт затухание · уровень ' + Math.round(gainAt(plan, t) * 100) + '%';
    if (st === 'interrupted') sub = 'Звук прерван (' + (session.pauseReason === 'media' ? 'вывод изменился' : session.pauseReason === 'other-instance' ? 'запущен в другом окне' : 'система') + '). Нажми «Продолжить».';
  } else if (st === 'ended') {
    sub = session.endReason === 'timer' ? 'Таймер завершён, звук выключен.' : 'Сеанс остановлен.';
  } else if (st === 'error') {
    sub = session.error;
  } else {
    sub = CHANNELS.filter(id => settings.channels[id].on && settings.channels[id].level > 0).map(id => NAMES[id] + ' ' + settings.channels[id].level + '%').join(' · ') || 'Включи хотя бы один звук';
  }
  $('#sub').textContent = sub;
  renderGraph(plan, t);
}

let graphKey = '';
function renderGraph(plan: Plan, t: number): void {
  const key = JSON.stringify(plan);
  const g = $('#graph');
  if (key !== graphKey) {
    graphKey = key;
    let d = '';
    const n = 240;
    for (let k = 0; k <= n; k++) {
      const x = k / n * 300, y = 60 - gainAt(plan, k / n * plan.end) * 54;
      d += (k ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    }
    g.innerHTML = `<line class="axis" x1="0" y1="60.5" x2="300" y2="60.5"/><path class="area" d="${d}L300 60L0 60Z"/><path class="curve" d="${d}"/><line class="pos" id="pos" x1="0" x2="0" y1="0" y2="64"/>`;
    const fadeStart = plan.ext ? plan.ext.at : plan.end - plan.fade;
    $('#fadeAt').textContent = 'затухание ' + clock(fadeStart);
    $('#endAt').textContent = clock(plan.end);
  }
  const x = Math.min(300, t / plan.end * 300).toFixed(1);
  const pos = g.querySelector('#pos');
  pos?.setAttribute('x1', x);
  pos?.setAttribute('x2', x);
}

// ---------- notices ----------
function notice(text: string, kind: '' | 'warn' | 'err' = '', action?: [string, () => void]): void {
  const n = h('div', { class: 'notice ' + kind, role: 'status' });
  n.textContent = text;
  if (action) {
    const b = h('button', {}, action[0]);
    b.onclick = () => { action[1](); n.remove(); };
    n.append(h('br'), b);
  }
  const close = h('button', { 'aria-label': 'Скрыть' }, 'Скрыть');
  close.onclick = () => n.remove();
  n.append(' ', close);
  $('#notices').append(n);
}

if (session.previous) {
  const p = session.previous;
  notice(`Прошлый сеанс не завершился штатно (последняя отметка ${clock(p.t)} из ${clock(p.end)}). Звук не запускается сам. Запись есть в журнале.`, 'warn');
}
if (speed > 1) notice(`Ускоренный режим ×${speed}: только для проверки интерфейса на компьютере. Не использовать для теста iPhone.`, 'warn');
if (!isSecureContext) notice('Страница открыта не по HTTPS: офлайн-копия и установка недоступны. Для iPhone используй адрес https://…', 'warn');

let lastRender = 0, pending = false;
session.onChange(() => {
  const now = performance.now();
  if (now - lastRender > 200) { lastRender = now; renderStatus(); }
  else if (!pending) { pending = true; setTimeout(() => { pending = false; lastRender = performance.now(); renderStatus(); }, 200); }
  if (tab === 'timer' && (session.state !== prevState)) renderPanel();
  if (tab === 'check' && (session.state !== prevState)) renderPanel();
  prevState = session.state;
});
let prevState = session.state;

setupOffline(journal, {
  onState(state, detail) { offline = state; offlineDetail = detail ?? ''; renderBadge(); if (tab === 'check') renderPanel(); },
  onUpdateReady(apply) {
    applyUpdate = apply;
    notice('Доступна новая сборка. Обновление применяется только без звука.', '', ['Обновить', () => {
      if (session.active) notice('Сначала заверши сеанс.', 'warn'); else applyUpdate?.();
    }]);
  },
}, () => !session.active);

function renderBadge(): void {
  const b = $('#offline');
  b.textContent = offline === 'ready' ? 'Офлайн готов' : offline === 'dev' ? 'dev' : offline === 'checking' ? 'Офлайн…' : 'Без офлайна';
  b.className = 'chip ' + (offline === 'ready' ? 'ok' : offline === 'checking' || offline === 'dev' ? '' : 'warn');
}

// The local test server (scripts/serve-iphone.mjs) accepts journal uploads.
fetch('./api/ping', { cache: 'no-store' }).then(r => r.ok && r.headers.get('x-tapalog') === 'p1').then(ok => {
  pcAvailable = !!ok;
  if (tab === 'check') renderPanel();
}).catch(() => {});

renderBadge();
renderPanel();
renderStatus();
