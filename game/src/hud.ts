// The DOM layer over the game: top bar with the meter, a status line, an arrow to the target when it is off
// screen, speed lines, and touch pedals. Styled in style.css (.drive-*).

import type { TouchInput } from './input';

export interface Chips { shift: string; urgent: boolean; combo: string; big: string; marks: string; clock: string; radio: boolean }
export interface Summary { total: number; fares: number; best: number; record: boolean }
export interface HudActions { close(): void; honk(): void; jump(): void; radio(): void; newShift(): void; freeRide(): void }

export interface Hud {
  el: HTMLElement;
  canvasHost: HTMLElement;
  setMeter(meter: number, fares: number, total: number, riding: boolean): void;
  setStatus(text: string): void;
  setPlace(num: string | null, name: string): void;
  arrow(x: number, y: number, angle: number, show: boolean, green: boolean): void;
  speed(level: number): void;
  chips(c: Chips): void;
  /** The turbo tank, 0..1, and whether it is burning. */
  turbo(level: number, burning: boolean): void;
  summary(s: Summary | null): void;
  readonly summaryOpen: boolean;
  loading(text: string | null): void;
  destroy(): void;
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html = '') => {
  const e = document.createElement(tag); e.className = cls; if (html) e.innerHTML = html; return e;
};

export function buildHud(num: string, name: string, touch: TouchInput, act: HudActions): Hud {
  const el = h('div', 'drive');
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', `Вози: ${name}`);
  const canvasHost = h('div', 'drive-canvas');
  const lines = h('div', 'drive-speedlines');
  const bar = h('div', 'drive-bar');
  const numEl = h('span', 'num', String(+num)), nameEl = h('strong', '', name);
  const faresEl = h('span', 'drive-fares', '🧍 0');
  const meterEl = h('span', 'drive-meter', '<b>0</b> ден');
  const close = h('button', 'drive-close', '×'); close.setAttribute('aria-label', 'Излези од возењето (Esc)');
  close.onclick = act.close;
  bar.append(numEl, nameEl, faresEl, meterEl, close);
  const status = h('div', 'drive-status');
  const chipsEl = h('div', 'drive-chips');
  const chip = (cls: string) => { const c = h('span', `drive-chip ${cls}`); chipsEl.appendChild(c); return c; };
  const shiftEl = chip('shift'), comboEl = chip('combo'), bigEl = chip('big'), marksEl = chip('marks'), clockEl = chip('clock');
  marksEl.title = 'Најдени потписи „МБ“';
  const radioEl = h('button', 'drive-chip radio', '📻'); radioEl.setAttribute('aria-label', 'Радио (R)'); radioEl.setAttribute('aria-pressed', 'false');
  radioEl.onclick = () => { act.radio(); radioEl.blur(); };
  chipsEl.appendChild(radioEl);
  const turboEl = h('div', 'drive-turbo', '<span>🔥 ТУРБО</span><i><b></b></i>'), turboFill = turboEl.querySelector('b')!;
  const arrowEl = h('div', 'drive-arrow', '<svg viewBox="-20 -20 40 40" width="44" height="44"><path d="M-12 -10 L16 0 L-12 10 L-6 0 Z" stroke="#2a2622" stroke-width="3.5" stroke-linejoin="round"/></svg>');
  const load = h('div', 'drive-loading', '<div class="drive-key">🚕</div><span></span>');

  // touch pedals (shown on touch screens by CSS)
  const pads = h('div', 'drive-pads');
  const btn = (c: 'gas' | 'reverse' | 'turbo' | 'handbrake' | 'honk' | 'jump', label: string, cls: string, title = label) => {
    const b = h('button', `drive-pad ${cls}`, label);
    b.setAttribute('aria-label', title);
    b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* synthetic events */ } b.classList.add('down'); if (c === 'honk' || c === 'jump') act[c](); else touch[c] = true; });
    const up = () => { b.classList.remove('down'); if (c !== 'honk' && c !== 'jump') touch[c] = false; };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    b.addEventListener('contextmenu', e => e.preventDefault());
    return b;
  };
  const left = h('div', 'drive-pad-group left'), right = h('div', 'drive-pad-group right');
  // steering wheel: put a thumb on it and slide left / right (or turn it round); it springs back when let go
  const wheel = h('div', 'drive-wheel', `<svg viewBox="-50 -50 100 100" width="100%" height="100%" aria-hidden="true">
    <circle r="44" fill="rgba(255,253,246,.92)" stroke="#1d1b18" stroke-width="6"/>
    <circle r="31" fill="none" stroke="#1d1b18" stroke-width="3" stroke-dasharray="4 6" opacity=".35"/>
    <path d="M-44 0 H-12 M12 0 H44 M0 12 V44" stroke="#1d1b18" stroke-width="7" stroke-linecap="round"/>
    <circle r="12" fill="#f7c600" stroke="#1d1b18" stroke-width="4"/>
    <path d="M0 -44 V-32" stroke="#e0443a" stroke-width="7" stroke-linecap="round"/></svg>`);
  wheel.setAttribute('role', 'slider'); wheel.setAttribute('aria-label', 'Волан: лизни лево или десно');
  const wheelSvg = wheel.firstElementChild as SVGElement;
  let grab: { id: number; x: number; a0: number; cx: number; cy: number } | null = null;
  const setSteer = (s: number) => {
    touch.steer = Math.max(-1, Math.min(1, s));
    wheelSvg.style.transform = `rotate(${touch.steer * 110}deg)`;
  };
  wheel.addEventListener('pointerdown', e => {
    e.preventDefault(); try { wheel.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    const r = wheel.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    grab = { id: e.pointerId, x: e.clientX, a0: Math.atan2(e.clientY - cy, e.clientX - cx), cx, cy };
    touch.steering = true; wheel.classList.add('down');
  });
  wheel.addEventListener('pointermove', e => {
    if (!grab || e.pointerId !== grab.id) return;
    // sliding sideways steers; turning the wheel round steers too (whichever says more)
    const bySlide = (e.clientX - grab.x) / 55;
    let da = Math.atan2(e.clientY - grab.cy, e.clientX - grab.cx) - grab.a0;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    const byTurn = Math.hypot(e.clientX - grab.cx, e.clientY - grab.cy) > 24 ? da / 1.6 : 0;
    setSteer(Math.abs(byTurn) > Math.abs(bySlide) ? byTurn : bySlide);
  });
  const release = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return;
    grab = null; touch.steering = false; wheel.classList.remove('down');
    setSteer(0);
  };
  wheel.addEventListener('pointerup', release); wheel.addEventListener('pointercancel', release); wheel.addEventListener('lostpointercapture', release);
  left.append(wheel);
  const turboBtn = btn('turbo', '🔥', 'turbo', 'Турбо');
  right.append(btn('honk', 'бип', 'honk', 'Сирена'), btn('handbrake', 'Р', 'hand', 'Рачна: дрифт'), turboBtn, btn('jump', '⤴', 'jump', 'Скок'), btn('reverse', '▼', 'brake', 'Кочи и назад'), btn('gas', '▲', 'gas', 'Гас'));
  pads.append(left, right);

  // the end of a shift
  const card = h('div', 'drive-card'); card.style.display = 'none';
  const cardText = h('div', 'drive-card-text');
  const again = h('button', 'primary', 'Нова смена'), free = h('button', '', 'Продолжи слободно');
  again.onclick = act.newShift; free.onclick = act.freeRide;
  const cardRow = h('div', 'drive-card-row'); cardRow.append(again, free); card.append(cardText, cardRow);

  el.append(canvasHost, lines, bar, status, chipsEl, turboEl, arrowEl, pads, card, load);
  document.body.appendChild(el);

  const put = (e: HTMLElement, text: string) => { if (e.textContent !== text) { e.textContent = text; e.style.display = text ? '' : 'none'; } };
  [shiftEl, comboEl, bigEl].forEach(e => { e.style.display = 'none'; });
  let lastMeter = '', lastTurbo = -1, open = false;
  return {
    el, canvasHost,
    setMeter(meter, fares, total, riding) {
      const m = `${riding ? meter : total}|${fares}|${riding}`;
      if (m === lastMeter) return; lastMeter = m;
      meterEl.innerHTML = riding ? `<b>${meter}</b> ден` : `<b>${total}</b> ден вкупно`;
      meterEl.classList.toggle('riding', riding);
      faresEl.textContent = `🧍 ${fares}`;
    },
    setStatus(text) { if (status.textContent !== text) status.textContent = text; },
    setPlace(num, name) {
      if (nameEl.textContent === name) return;
      nameEl.textContent = name; numEl.textContent = num ? String(+num) : '·';
      bar.classList.remove('arrive'); void bar.offsetWidth; bar.classList.add('arrive');   // a little bounce on each new neighbourhood
    },
    arrow(x, y, angle, show, green) {
      arrowEl.style.display = show ? '' : 'none';
      if (!show) return;
      arrowEl.style.transform = `translate(${x}px, ${y}px) rotate(${angle}rad)`;
      arrowEl.classList.toggle('green', green);
    },
    speed(level) { lines.style.opacity = String(Math.max(0, (level - 0.82) / 0.18) * 0.9); },
    chips(c) {
      put(shiftEl, c.shift); shiftEl.classList.toggle('urgent', c.urgent);
      const was = comboEl.textContent!.split(' · ')[0]; put(comboEl, c.combo);
      if (c.combo.split(' · ')[0] !== was) { comboEl.classList.remove('pop'); void comboEl.offsetWidth; comboEl.classList.add('pop'); }   // not on every tick of its countdown
      put(bigEl, c.big); put(marksEl, c.marks); put(clockEl, c.clock);
      if (radioEl.classList.contains('on') !== c.radio) { radioEl.classList.toggle('on', c.radio); radioEl.setAttribute('aria-pressed', String(c.radio)); }
    },
    turbo(level, burning) {
      const l = Math.round(level * 100);
      if (l !== lastTurbo) { lastTurbo = l; turboFill.style.width = `${l}%`; turboBtn.style.setProperty('--fill', `${l}%`); turboEl.classList.toggle('full', l >= 100); }
      turboEl.classList.toggle('burning', burning);
    },
    get summaryOpen() { return open; },
    summary(s) {
      open = !!s; card.style.display = s ? '' : 'none';
      if (!s) return;
      cardText.innerHTML = `<h2>${s.record ? '🏆 Нов рекорд!' : '⏱ Крај на смената'}</h2><p class="sum"><b>${s.total}</b> ден</p><p>${s.fares} ${s.fares === 1 ? 'возење' : 'возења'} · најдобра смена ${s.best} ден</p>`;
      again.focus({ preventScroll: true });
    },
    loading(text) { load.style.display = text ? '' : 'none'; if (text) load.querySelector('span')!.textContent = text; },
    destroy() { el.remove(); },
  };
}
