// The passenger can't stop talking: a speech bubble over the taxi, with small talk and reactions to your driving.
const LINES = {
  chat: ['Кај мене горе има најдобар бурек.', 'А бе, дали ќе врне?', 'Тука порано беше ливада.', 'Мојот брат исто вози такси.', 'Ова само локалец го знае!',
    'Пушти малку радио, шефе.', 'Колку такси-мапи имаш нацртано?', 'Некогаш беше пет денари до Плоштад.', 'Убаво си ја нацртал оваа улица.',
    'Немој преку мостот, ќе заглавиме.', 'Знаеш ли кратенка?', 'Јас инаку само со автобус…'],
  wrong: ['Лево! Не, другото лево!', 'Шефе, не е натаму!', 'Ме носиш преку Куманово?', 'Мислам дека промашивме…'],
  crash: ['Еј! Полека!', 'Леле, браникот!', 'Тоа беше туѓа кола!', 'Ќе пишуваме европски?'],
  bus: ['Автобус бе, човече!', 'Двокатниот не го виде?!'],
  water: ['Ова такси плива ли?', 'Вардар не е улица!', 'Ми влезе вода во чевлите!'],
  desk: ['Каде сме сега?', 'Излеговме од мапата!', 'Тука завршува хартијата…'],
  drift: ['Уаааа!', 'Како на филм!', 'Ми се врти!'],
  jump: ['Летамеее!', 'Мајкооо!', 'Ова не е авион!'],
  turbo: ['Држи се!', 'Гас, шефе, гас!', 'Ова е возење!'],
  late: ['Доцнам, шефе!', 'Без бакшиш ова…', 'Пешки ќе стигнев…'],
  block: ['Низ дворови ли возиме?', 'Ова е туѓа градина!'],
  big: ['Леле, пораснавме!', 'Ова е џип, не такси!', 'Сега сме поголеми од автобус!', 'Што имаше во таа печурка?!'],
  coin: ['Еве го потписот на МБ!', 'Ова е за в музеј!'],
};
export type Mood = keyof typeof LINES;

export interface Talk {
  /** Say something in this mood; returns false when the passenger is already talking or just said so. */
  say(mood: Mood): boolean;
  /** The driver's own words: shown with or without a passenger. */
  shout(text: string): void;
  update(dt: number, x: number, y: number, riding: boolean): void;
  readonly text: string;
  destroy(): void;
}

export function buildTalk(host: HTMLElement): Talk {
  const el = document.createElement('div');
  el.className = 'drive-talk'; el.setAttribute('aria-live', 'off');
  const inner = document.createElement('span'); el.appendChild(inner); host.appendChild(el);
  const urgent = new Set<Mood>(['crash', 'bus', 'jump', 'coin', 'big']);
  const last: Partial<Record<Mood, string>> = {}, cool: Partial<Record<Mood, number>> = {};
  let left = 0, next = 5, t = 0, inside = false, driver = false;
  function say(mood: Mood): boolean {
    if (!inside || (driver && left > 0) || (cool[mood] ?? 0) > t || (left > 0.4 && !urgent.has(mood))) return false;
    const pool = LINES[mood].filter(l => l !== last[mood]), line = pool[Math.floor(Math.random() * pool.length)];
    driver = false; last[mood] = line; cool[mood] = t + (urgent.has(mood) ? 3 : 9);
    inner.textContent = line; left = 1.6 + line.length * 0.055; next = 6 + Math.random() * 5;
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
    return true;
  }
  return {
    say,
    shout(text) {
      driver = true; inner.textContent = text; left = 2.6;
      el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
    },
    get text() { return left > 0 ? inner.textContent || '' : ''; },
    update(dt, x, y, riding) {
      t += dt;
      if (riding !== inside) { inside = riding; next = 4; if (!riding && !driver) left = 0; }
      if (left > 0) left -= dt; else if (inside && (next -= dt) <= 0) say('chat');
      if (left <= 0) { el.classList.remove('on'); return; }
      const half = Math.min(120, el.offsetWidth / 2) + 8;
      el.style.left = `${Math.max(half, Math.min(window.innerWidth - half, x))}px`; el.style.top = `${y}px`;
    },
    destroy() { el.remove(); },
  };
}
