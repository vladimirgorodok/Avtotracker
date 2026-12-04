/** Форматирование и разбор значений: даты, числа, расстояния. */

export function todayIso(): string {
  return toIsoDate(new Date());
}

/**
 * Отметка времени по местным часам с указанием пояса. Нужна там, где дата
 * важна человеку (заправка, поступление): иначе после полуночи по Москве
 * запись уходила бы во вчерашний день, ведь UTC ещё не перешагнул полночь.
 * Хранится как «ГГГГ-ММ-ДДTчч:мм:сс.мсс±чч:мм» — первые 10 знаков дают
 * местную дату, а разбор через new Date() идёт верно.
 */
export function nowLocalIso(d = new Date()): string {
  const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, '0');
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const off = `${sign}${pad(Math.floor(Math.abs(offsetMin) / 60))}:${pad(Math.abs(offsetMin) % 60)}`;
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}${off}`
  );
}

/** Текущий месяц по местным часам, 'ГГГГ-ММ'. Ночью по Москве не отстаёт на день. */
export function todayMonthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 'ГГГГ-ММ-ДД' → 'ДД.ММ.ГГГГ' */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = String(iso).slice(0, 10);
  const [y, m, d] = s.split('-');
  if (!y || !m || !d) return String(iso);
  return `${d}.${m}.${y}`;
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const s = String(iso);
  // Дата без времени — так и показываем: иначе полночь UTC превращается в «03:00».
  if (!/[T ]\d{1,2}:\d{2}/.test(s)) return fmtDate(s);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return `${fmtDate(toIsoDate(d))}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Значение для input type="datetime-local" */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Значение из input type="datetime-local" → отметка с местным поясом.
 * Раньше здесь сохранялся UTC (toISOString), и заправка после полуночи по
 * Москве попадала во вчерашний месяц. Сейчас пишем то же, что и nowLocalIso.
 */
export function fromLocalInput(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return nowLocalIso(d);
}

/**
 * Месяц «ГГГГ-ММ» для фильтров и итогов.
 *
 * Если в строке есть время, месяц берём по местным часам: запись
 * «2026-01-01T00:30:00.000Z» в Москве сделана уже в январе, а не в декабре.
 * Даты без времени режутся как есть — у них часового пояса нет.
 */
export function monthKey(iso: string | null | undefined): string {
  const s = String(iso ?? '');
  if (/[T ]\d{1,2}:\d{2}/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return todayMonthKey(d);
  }
  return s.slice(0, 7);
}

const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

export function monthLabel(key: string): string {
  if (!key || key.length < 7) return 'Все месяцы';
  const y = key.slice(0, 4);
  const m = Number(key.slice(5, 7));
  const name = MONTHS[m - 1] ?? '';
  return `${name} ${y} г.`;
}

/**
 * Месяцы для фильтра: только те, где есть данные, плюс текущий и выбранный.
 * Пустые месяцы прошлых лет в списке не нужны.
 */
export function monthChoices(withData: string[] = [], selected = ''): string[] {
  const now = new Date();
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const set = new Set(withData.filter((m) => /^\d{4}-\d{2}$/.test(m)));
  set.add(cur);
  if (/^\d{4}-\d{2}$/.test(selected)) set.add(selected);
  return [...set].sort((a, b) => b.localeCompare(a));
}

/**
 * Прошлый месяц — «ГГГГ-ММ». Деньги обычно приходят за уже отработанный месяц,
 * поэтому у поступления месяц оплаты по умолчанию предыдущий.
 */
export function prevMonthKey(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Месяцы для поля «Месяц оплаты»: месяцы с данными, текущий, прошлый и выбранный.
 * Пустые будущие месяцы (следующий год) в списке не нужны — их не показываем.
 */
export function payMonthChoices(withData: string[] = [], selected = ''): string[] {
  const now = new Date();
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const set = new Set(withData.filter((m) => /^\d{4}-\d{2}$/.test(m)));
  set.add(key(now)); // текущий месяц — подставляется в новую операцию
  set.add(key(new Date(now.getFullYear(), now.getMonth() - 1, 1))); // зарплата за прошлый месяц
  if (/^\d{4}-\d{2}$/.test(selected)) set.add(selected);
  return [...set].sort((a, b) => b.localeCompare(a));
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

/**
 * Числа форматируем через готовые форматтеры: создание Intl.NumberFormat на
 * каждый вызов стоит очень дорого, а в списках форматируются сотни значений
 * на каждое нажатие. Замер: 20 000 чисел — 2,4 с без кэша против 28 мс с ним.
 */
const numberFormats = new Map<number, Intl.NumberFormat>();

function numberFormat(digits: number): Intl.NumberFormat {
  let f = numberFormats.get(digits);
  if (!f) {
    f = new Intl.NumberFormat('ru-RU', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    numberFormats.set(digits, f);
  }
  return f;
}

export function fmtNumber(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return numberFormat(digits).format(v);
}

export function fmtMoney(v: number | null | undefined, currency = ''): string {
  const n = fmtNumber(v, Number.isInteger(v ?? 0) ? 0 : 2);
  return currency ? `${n} ${currency}` : n;
}

export function parseNumber(v: string): number | null {
  if (v === null || v === undefined) return null;
  const cleaned = String(v).replace(/\s/g, '').replace(',', '.');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** '56.001765,37.531211' → координаты */
export function parseCoords(v: string): { lat: number; lon: number } | null {
  const m = String(v)
    .trim()
    .match(/^(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.'));
  const lon = Number(m[2].replace(',', '.'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

export function fmtCoords(lat: number | null, lon: number | null): string {
  if (lat === null || lon === null) return '';
  return `${lat.toFixed(6)},${lon.toFixed(6)}`;
}

/** Нативная оболочка (Android) — открываем приложения навигации через geo: */
function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

/**
 * Ссылка на навигацию по координатам или адресу.
 * На телефоне открывает приложения навигации (Яндекс, 2ГИС, Google и т. п.),
 * в браузере — карту Яндекс.Карт.
 */
export function mapLink(lat: number | null, lon: number | null, address?: string, label?: string): string {
  const name = label ? `(${encodeURIComponent(label)})` : '';
  if (lat !== null && lon !== null) {
    return isNativeApp()
      ? `geo:${lat},${lon}?q=${lat},${lon}${name}`
      : `https://yandex.ru/maps/?rtext=~${lat},${lon}&rtt=auto`;
  }
  const query = encodeURIComponent(address ?? label ?? '');
  return isNativeApp() ? `geo:0,0?q=${query}` : `https://yandex.ru/maps/?text=${query}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}
