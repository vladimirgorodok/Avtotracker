/**
 * Ход запуска приложения.
 *
 * База открывается ровно один раз, но рассказать о шагах нужно двум экранам
 * сразу: экрану запуска и запасному экрану подготовки. Поэтому прогресс идёт
 * через общую подписку, а не через колбэк одного из них.
 */

export interface BootState {
  text: string;
  percent: number;
}

let state: BootState = { text: 'Начинаю работу', percent: 4 };
const listeners = new Set<(s: BootState) => void>();

/** Сообщить, что сейчас происходит при запуске */
export function reportBoot(text: string, percent: number): void {
  const next = { text, percent: Math.max(0, Math.min(100, Math.round(percent))) };
  // Одинаковые сообщения подряд не рассылаем: лишние перерисовки ни к чему
  if (next.text === state.text && next.percent === state.percent) return;
  state = next;
  for (const fn of listeners) fn(state);
}

export function bootState(): BootState {
  return state;
}

/** Подписаться на ход запуска; сразу приходит текущее состояние */
export function onBootProgress(fn: (s: BootState) => void): () => void {
  listeners.add(fn);
  fn(state);
  return () => {
    listeners.delete(fn);
  };
}
