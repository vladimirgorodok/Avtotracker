/**
 * Правила новой заявки — «обучение» приложения на своих же перевозках.
 *
 * Смысл: рейсы повторяются. Если водитель всегда грузится у Озона и везёт
 * обратно на Озон, приложение запоминает это один раз и дальше само ставит
 * выгрузку. То же с грузом: у такого-то места типовой груз.
 *
 * Правило двух видов:
 *   unload — у погрузки такая-то фирма или место → у выгрузки вот это место;
 *   cargo  — у погрузки такая-то фирма или место → везём вот такой груз.
 *
 * Правила не прячутся от человека: список виден в «Ещё → Правила заявок»,
 * каждое можно поправить, выключить или удалить, а «Найти по истории» заново
 * пересобирает их из прошлых перевозок. Приложение само правило никогда не
 * применяет втайне: в заявке видно, что подставлено по правилу, и это можно
 * изменить.
 */

import { dbSync } from '../db';
import { insertRow, listAll, refs, softDelete, updateRow, uid } from '../db/repo';
import { normalizeName } from './names';
import type { Id, OrderRule } from '../types';

/* ------------------------------------------------------------------ */
/* Чтение                                                             */
/* ------------------------------------------------------------------ */

export function listRules(kind?: OrderRule['kind']): OrderRule[] {
  const rows = listAll<OrderRule>('order_rules', 'kind, hits DESC, from_name');
  return kind ? rows.filter((r) => r.kind === kind) : rows;
}

/** Ключ правила: вид + от чего + что */
function ruleKey(kind: string, fromKind: string, fromName: string, toName: string): string {
  return `${kind}|${fromKind}|${normalizeName(fromName)}|${normalizeName(toName)}`;
}

/**
 * Правило по названию места или фирмы погрузки.
 *
 * Ищем и по месту, и по фирме — в каком виде правило ни завели бы. Приоритет у
 * места: оно точнее («Озон Склад» важнее, чем «Озон» вообще). Правило, заведённое
 * по одному складу Озона, работает и для другого склада той же фирмы — водителю
 * не нужно повторять его на каждый адрес. Выключенные правила пропускаем.
 */
export function findRule(
  kind: OrderRule['kind'],
  from: { company: string; place: string },
): OrderRule | null {
  const rules = listRules(kind).filter((r) => Number(r.enabled) !== 0);
  const placeName = normalizeName(from.place);
  let companyName = normalizeName(from.company);

  // Фирма может быть не указана в заявке — найдём её по месту погрузки
  const allPlaces = refs.places();
  if (!companyName && placeName) {
    const place = allPlaces.find((p) => normalizeName(p.name) === placeName);
    companyName = place?.company_id
      ? normalizeName(refs.company(place.company_id)?.name ?? '')
      : '';
  }
  const placesOfCompany = new Set(
    companyName
      ? allPlaces
          .filter((p) => normalizeName(refs.company(p.company_id)?.name ?? '') === companyName)
          .map((p) => normalizeName(p.name))
      : [],
  );

  const matches = rules.filter((r) => {
    const name = normalizeName(r.from_name);
    if (!name) return false;
    if (r.from_kind === 'place') return name === placeName || placesOfCompany.has(name);
    return name === companyName || name === placeName;
  });
  if (matches.length === 0) return null;

  // Сначала правило по самому месту, потом по фирме; среди равных — самое частое
  const best = matches.sort((a, b) => {
    const byPlaceA = normalizeName(a.from_name) === placeName ? 1 : 0;
    const byPlaceB = normalizeName(b.from_name) === placeName ? 1 : 0;
    if (byPlaceA !== byPlaceB) return byPlaceB - byPlaceA;
    if (a.from_kind !== b.from_kind) return a.from_kind === 'place' ? -1 : 1;
    return Number(b.hits) - Number(a.hits);
  })[0];
  return best ?? null;
}

/* ------------------------------------------------------------------ */
/* Запись                                                             */
/* ------------------------------------------------------------------ */

/**
 * Добавить правило или усилить уже существующее. Возвращает правило.
 * Повторное «обучение» тому же правилу просто увеличивает счётчик.
 */
export function learnRule(input: {
  kind: OrderRule['kind'];
  fromKind: 'company' | 'place';
  fromName: string;
  toName: string;
  auto?: boolean;
  note?: string;
}): OrderRule | null {
  const fromName = input.fromName.trim();
  const toName = input.toName.trim();
  if (!fromName || !toName) return null;

  const key = ruleKey(input.kind, input.fromKind, fromName, toName);
  const existing = listRules().find(
    (r) => ruleKey(r.kind, r.from_kind, r.from_name, r.to_name) === key,
  );
  if (existing) {
    updateRow('order_rules', existing.id, { hits: Number(existing.hits) + 1 });
    return { ...existing, hits: Number(existing.hits) + 1 };
  }

  const id = uid();
  insertRow('order_rules', {
    id,
    kind: input.kind,
    from_kind: input.fromKind,
    from_name: fromName,
    to_name: toName,
    hits: 1,
    // Правило, найденное по истории, помечаем: его видно и можно удалить
    auto: input.auto === false ? 0 : 1,
    enabled: 1,
    note: input.note ?? '',
  });
  return listRules().find((r) => r.id === id) ?? null;
}

export function removeRule(id: Id): void {
  softDelete('order_rules', id);
}

export function setRuleEnabled(id: Id, enabled: boolean): void {
  // Выключенное правило остаётся в списке, но при подстановке не учитывается
  updateRow('order_rules', id, { enabled: enabled ? 1 : 0 });
}

/* ------------------------------------------------------------------ */
/* Обучение по истории                                                */
/* ------------------------------------------------------------------ */

export interface LearnedSummary {
  /** Сколько правил нашлось в истории */
  total: number;
  unload: number;
  cargo: number;
  /** Примеры для рассказа: «Озон → Озон» */
  samples: string[];
}

/**
 * Пересобрать правила по прошлым перевозкам.
 *
 * Смотрим только законченные поездки, где есть и погрузка, и выгрузка. Для
 * каждой пары «фирма или место погрузки → место выгрузки» считаем, сколько раз
 * так было. Правило заводим, если:
 *   - пара повторилась хотя бы дважды и это не меньше половины всех рейсов
 *     с этой погрузкой (иначе это случайность, а не правило);
 *   - выгрузка не то же самое, что погрузка по адресу (иначе правило пустое).
 *
 * Чем чаще пара, тем больше счётчик hits — по нему правила и сортируются.
 * Уже заведённые руками правила не трогаем: только обновляем счётчик.
 */
export function learnFromHistory(): LearnedSummary {
  const rows = dbSync().all<Record<string, unknown>>(
    `SELECT t.id AS trip_id
       FROM trips t
      WHERE t.deleted = 0 AND t.status IN ('done', 'charged')`,
  );

  /** Откуда → куда: сколько раз */
  const unloadPairs = new Map<string, { from: string; fromKind: 'company' | 'place'; to: string; count: number }>();
  /** Откуда → какой груз */
  const cargoPairs = new Map<string, { from: string; fromKind: 'company' | 'place'; cargo: string; count: number }>();
  /** Сколько рейсов с каждой погрузкой — чтобы отличить правило от случайности */
  const fromTotals = new Map<string, number>();

  for (const row of rows) {
    const tripId = String(row.trip_id);
    const points = dbSync().all<Record<string, unknown>>(
      `SELECT * FROM trip_points WHERE deleted = 0 AND trip_id = ? ORDER BY seq, created_at`,
      [tripId],
    );
    const load = points.find((p) => p.kind === 'load' && p.place_id);
    const unload = points.filter((p) => p.kind === 'unload' && p.place_id).slice(-1)[0];
    if (!load?.place_id) continue;

    const loadPlace = refsById(String(load.place_id));
    if (!loadPlace) continue;
    const loadCompany = loadPlace.company_id ? refsById(String(loadPlace.company_id)) : null;
    // Для правила берём фирму: она понятнее человеку, а место — запасной вариант
    const fromKind: 'company' | 'place' = loadCompany ? 'company' : 'place';
    const fromName = loadCompany ? String(loadCompany.name ?? '') : String(loadPlace.name ?? '');
    if (!fromName.trim()) continue;
    const fromKey = `${fromKind}|${normalizeName(fromName)}`;
    fromTotals.set(fromKey, (fromTotals.get(fromKey) ?? 0) + 1);

    const trip = dbSync().one<{ cargo_type_id: string | null }>(
      'SELECT cargo_type_id FROM trips WHERE id = ?',
      [tripId],
    );
    const cargo = trip?.cargo_type_id ? refsById(String(trip.cargo_type_id)) : null;
    if (cargo?.name) {
      const cargoKey = `${fromKey}|${normalizeName(String(cargo.name))}`;
      const item = cargoPairs.get(cargoKey) ?? {
        from: fromName,
        fromKind,
        cargo: String(cargo.name),
        count: 0,
      };
      item.count++;
      cargoPairs.set(cargoKey, item);
    }

    if (!unload?.place_id) continue;
    const unloadPlace = refsById(String(unload.place_id));
    if (!unloadPlace) continue;
    // Выгрузка — то же место, что погрузка: правило ничего не даёт
    if (
      normalizeName(String(unloadPlace.name ?? '')) === normalizeName(String(loadPlace.name ?? '')) &&
      String(unloadPlace.address ?? '') === String(loadPlace.address ?? '')
    ) {
      continue;
    }
    const toName = String(unloadPlace.name ?? '');
    if (!toName.trim()) continue;
    const key = `${fromKey}|${normalizeName(toName)}`;
    const item = unloadPairs.get(key) ?? { from: fromName, fromKind, to: toName, count: 0 };
    item.count++;
    unloadPairs.set(key, item);
  }

  const threshold = (fromKey: string) => Math.max(2, Math.ceil((fromTotals.get(fromKey) ?? 0) / 2));
  const mine = listRules();
  let unload = 0;
  let cargo = 0;
  const samples: string[] = [];

  for (const [key, item] of unloadPairs) {
    const fromKey = key.slice(0, key.lastIndexOf('|'));
    if (item.count < threshold(fromKey)) continue;
    const found = mine.find(
      (r) => ruleKey(r.kind, r.from_kind, r.from_name, r.to_name) === ruleKey('unload', item.fromKind, item.from, item.to),
    );
    if (found) {
      if (Number(found.hits) < item.count) updateRow('order_rules', found.id, { hits: item.count });
    } else {
      learnRule({
        kind: 'unload',
        fromKind: item.fromKind,
        fromName: item.from,
        toName: item.to,
        auto: true,
        note: 'найдено по истории',
      });
      // learnRule ставит hits=1; поставим настоящее число повторов
      const made = listRules().find(
        (r) => ruleKey(r.kind, r.from_kind, r.from_name, r.to_name) === ruleKey('unload', item.fromKind, item.from, item.to),
      );
      if (made) updateRow('order_rules', made.id, { hits: item.count });
      unload++;
    }
    if (samples.length < 5) samples.push(`${item.from} → ${item.to}`);
  }

  for (const [key, item] of cargoPairs) {
    const fromKey = key.slice(0, key.lastIndexOf('|'));
    if (item.count < threshold(fromKey)) continue;
    const found = mine.find(
      (r) => ruleKey(r.kind, r.from_kind, r.from_name, r.to_name) === ruleKey('cargo', item.fromKind, item.from, item.cargo),
    );
    if (found) {
      if (Number(found.hits) < item.count) updateRow('order_rules', found.id, { hits: item.count });
    } else {
      learnRule({
        kind: 'cargo',
        fromKind: item.fromKind,
        fromName: item.from,
        toName: item.cargo,
        auto: true,
        note: 'найдено по истории',
      });
      const made = listRules().find(
        (r) => ruleKey(r.kind, r.from_kind, r.from_name, r.to_name) === ruleKey('cargo', item.fromKind, item.from, item.cargo),
      );
      if (made) updateRow('order_rules', made.id, { hits: item.count });
      cargo++;
    }
    if (samples.length < 8) samples.push(`${item.from} → груз ${item.cargo}`);
  }

  return { total: unload + cargo, unload, cargo, samples: [...new Set(samples)] };
}

/** Запись справочника по id — короткая и без лишних полей */
function refsById(id: Id): Record<string, unknown> | null {
  return (
    dbSync().one<Record<string, unknown>>('SELECT * FROM places WHERE id = ?', [id]) ??
    dbSync().one<Record<string, unknown>>('SELECT * FROM companies WHERE id = ?', [id]) ??
    dbSync().one<Record<string, unknown>>('SELECT * FROM cargo_types WHERE id = ?', [id]) ??
    null
  );
}

/* ------------------------------------------------------------------ */
/* Что приложение рассказывает человеку                               */
/* ------------------------------------------------------------------ */

/** Короткая подпись правила: «Озон → Озон» или «Озон → груз Грунт» */
export function ruleText(rule: OrderRule): string {
  const from = `${rule.from_kind === 'company' ? 'фирма' : 'место'} ${rule.from_name}`;
  return rule.kind === 'unload'
    ? `${from} → выгрузка ${rule.to_name}`
    : `${from} → груз ${rule.to_name}`;
}

/** Сколько правил заведено — для пункта меню */
export function rulesSummary(): string {
  const rules = listRules();
  if (rules.length === 0) return 'Пока нет — приложение учится на ваших рейсах';
  const unload = rules.filter((r) => r.kind === 'unload').length;
  const cargo = rules.length - unload;
  const parts: string[] = [];
  if (unload > 0) parts.push(`${unload} по маршруту`);
  if (cargo > 0) parts.push(`${cargo} по грузу`);
  return parts.join(' · ');
}
