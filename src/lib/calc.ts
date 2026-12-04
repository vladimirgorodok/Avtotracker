/** Расчёты по путевым листам, перевозкам и топливу. */

import { dbSync } from '../db';
import {
  financeRepo,
  getSettings,
  refs,
  refuelRepo,
  tripRepo,
  vehicleRepo,
  waybillRepo,
} from '../db/repo';
import type { AppSettings, Id, Place, Refueling, Trip, TripPoint, Waybill } from '../types';

export interface TripSummary {
  trip: Trip;
  points: TripPoint[];
  loads: TripPoint[];
  unloads: TripPoint[];
  firstLoad: TripPoint | null;
  lastUnload: TripPoint | null;
  /** Следующая невыполненная точка маршрута */
  nextPoint: TripPoint | null;
  dateLoad: string | null;
  dateUnload: string | null;
  /** Место погрузки и выгрузки целиком — чтобы карточке не искать его снова */
  placeLoad: Place | null;
  placeUnload: Place | null;
  placeLoadName: string;
  placeUnloadName: string;
  totalWeight: number;
  pointsCount: number;
  doneCount: number;
  amount: number;
  progress: number;
  title: string;
  status: Trip['status'];
  /** Поездка закончена (выполнена или начислена) */
  completed: boolean;
  /** По поездке есть начисление в финансах */
  charged: boolean;
  /** Дата для сортировки: загрузка, выгрузка или момент создания */
  sortKey: string;
}

/**
 * Данные, общие для пачки перевозок: точки по поездкам и отметки о начислениях.
 * Без него summarizeTrip на каждую поездку делал бы 3–4 запроса, и список из
 * сотни перевозок упирался бы в число записей, а не в работу экрана.
 */
export interface TripContext {
  pointsByTrip: Map<Id, TripPoint[]>;
  chargedTrips: Set<Id>;
}

export function buildTripContext(trips: Trip[]): TripContext {
  const pointsByTrip = new Map<Id, TripPoint[]>();
  const chargedTrips = new Set<Id>();
  const ids = trips.map((t) => t.id);
  if (ids.length === 0) return { pointsByTrip, chargedTrips };
  // SQLite ограничивает число параметров: в списках бывает больше 900 перевозок,
  // поэтому читаем пачками
  const CHUNK = 500;
  for (let start = 0; start < ids.length; start += CHUNK) {
    const chunk = ids.slice(start, start + CHUNK);
    const placeholders = chunk.map(() => '?').join(', ');
    const points = dbSync().all<Record<string, unknown>>(
      `SELECT * FROM trip_points WHERE deleted = 0 AND trip_id IN (${placeholders})
       ORDER BY seq, created_at`,
      chunk,
    );
    for (const raw of points) {
      const p = raw as unknown as TripPoint;
      const list = pointsByTrip.get(p.trip_id);
      if (list) list.push(p);
      else pointsByTrip.set(p.trip_id, [p]);
    }
    const charges = dbSync().all<{ trip_id: string }>(
      `SELECT trip_id FROM finance_ops WHERE deleted = 0 AND kind = 'charge' AND trip_id IN (${placeholders})`,
      chunk,
    );
    for (const c of charges) if (c.trip_id) chargedTrips.add(c.trip_id);
  }
  return { pointsByTrip, chargedTrips };
}

/** Сводка по перевозке: без контекста читает её точки и начисления сама */
export function summarizeTrip(trip: Trip, ctx: TripContext | null = null): TripSummary {
  const points = ctx ? ctx.pointsByTrip.get(trip.id) ?? [] : tripRepo.points(trip.id);
  const loads = points.filter((p) => p.kind === 'load');
  const unloads = points.filter((p) => p.kind === 'unload');
  const firstLoad = loads[0] ?? null;
  const lastUnload = unloads[unloads.length - 1] ?? null;
  const placeLoad = refs.place(firstLoad?.place_id ?? null);
  const placeUnload = refs.place(lastUnload?.place_id ?? null);
  const placeLoadName = placeLoad?.name ?? '';
  const placeUnloadName = placeUnload?.name ?? '';
  // Вес указывается у самой поездки; вес точек берём в расчёт только как запасной вариант.
  const totalWeight = trip.weight ?? (points.reduce((s, p) => s + (p.weight ?? 0), 0) || 0);
  const doneCount = points.filter((p) => p.status === 'done').length;
  const dateLoad = firstLoad?.fact_date ?? firstLoad?.plan_date ?? null;
  const dateUnload = lastUnload?.fact_date ?? lastUnload?.plan_date ?? null;
  const completed = trip.status !== 'planned';
  const charged = ctx
    ? ctx.chargedTrips.has(trip.id)
    : financeRepo.byTrip(trip.id).some((o) => o.kind === 'charge');

  return {
    trip,
    points,
    loads,
    unloads,
    firstLoad,
    lastUnload,
    placeLoad,
    placeUnload,
    nextPoint: points.find((p) => p.status !== 'done') ?? null,
    dateLoad,
    dateUnload,
    placeLoadName,
    placeUnloadName,
    totalWeight,
    pointsCount: points.length,
    doneCount,
    amount: trip.amount ?? autoTripAmountSafe(points.length),
    progress: points.length === 0 ? 0 : doneCount / points.length,
    title: `${placeLoadName || '—'} → ${placeUnloadName || '—'}`,
    status: trip.status,
    completed,
    charged,
    sortKey: dateLoad ?? dateUnload ?? (trip.created_at ?? '').slice(0, 10),
  };
}

/**
 * Примечание для начисления: сначала наименование поездки (погрузка → выгрузка),
 * потом пояснение. Если мест нет — остаётся прежний текст.
 */
export function chargeNoteText(from: string, to: string): string {
  const where = [from, to].filter((name) => name.trim() !== '').join(' → ');
  return where ? `${where} — начислено за перевозку` : 'Начислено за перевозку';
}

/** Порядок перевозок: сначала текущие (незаконченные), затем свежие по дате. */
export function sortTrips(list: TripSummary[]): TripSummary[] {
  return [...list].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    return b.sortKey.localeCompare(a.sortKey);
  });
}

/** Сводка по пачке перевозок: точки и начисления читаются пачкой, а не по одной */
export function summarizeTrips(trips: Trip[]): TripSummary[] {
  const ctx = buildTripContext(trips);
  return trips.map((t) => summarizeTrip(t, ctx));
}

/** Начисление за перевозку: базовая сумма плюс доплата за точки сверх базовых */
export function autoTripAmount(settings: AppSettings, pointsCount: number): number {
  const extra = Math.max(0, pointsCount - settings.base_points);
  return settings.base_amount + extra * settings.extra_point_amount;
}

/**
 * Действующая сумма перевозки. У новых перевозок `amount` пустой — сумма
 * считается по точкам и меняется вместе с маршрутом. Значение, вписанное
 * руками, главнее расчёта: его водитель указал сам.
 */
export function tripAmount(trip: Pick<Trip, 'amount' | 'id'>, pointsCount: number): number {
  if (trip.amount !== null && trip.amount !== undefined) return trip.amount;
  return autoTripAmountSafe(pointsCount);
}

function autoTripAmountSafe(pointsCount: number): number {
  try {
    return autoTripAmount(getSettings(), pointsCount);
  } catch {
    return 0;
  }
}

/**
 * Похоже ли, что сумму вписали руками: она не равна расчётной на текущее
 * число точек. Тогда пересчёт по точкам её не трогает.
 */
export function amountIsManual(trip: Pick<Trip, 'amount' | 'id'>, pointsCount: number): boolean {
  if (trip.amount === null || trip.amount === undefined) return false;
  try {
    return trip.amount !== autoTripAmount(getSettings(), pointsCount);
  } catch {
    return true;
  }
}

export interface WaybillTotals {
  waybill: Waybill;
  trips: TripSummary[];
  tripsCount: number;
  mileage: number | null;
  refueled: number;
  refuelCount: number;
  consumed: number | null;
  avgConsumption: number | null;
  normConsumption: number | null;
  charged: number;
  weight: number;
  errors: string[];
  warnings: string[];
  vehicleTitle: string;
  trailerTitle: string;
  periodLabel: string;
}

export interface WaybillContext {
  tripsByWaybill: Map<Id, Trip[]>;
  refuelsByWaybill: Map<Id, Refueling[]>;
  tripCtx: TripContext;
}

/** Данные для пачки листов: перевозки и заправки читаются одним запросом */
export function buildWaybillContext(): WaybillContext {
  const trips = tripRepo.all();
  const tripsByWaybill = new Map<Id, Trip[]>();
  for (const t of trips) {
    const list = tripsByWaybill.get(t.waybill_id);
    if (list) list.push(t);
    else tripsByWaybill.set(t.waybill_id, [t]);
  }
  const refuelsByWaybill = new Map<Id, Refueling[]>();
  for (const r of refuelRepo.list()) {
    if (!r.waybill_id) continue;
    const list = refuelsByWaybill.get(r.waybill_id);
    if (list) list.push(r);
    else refuelsByWaybill.set(r.waybill_id, [r]);
  }
  return { tripsByWaybill, refuelsByWaybill, tripCtx: buildTripContext(trips) };
}

export function summarizeWaybills(list: Waybill[]): WaybillTotals[] {
  const ctx = buildWaybillContext();
  return list.map((wb) => summarizeWaybill(wb, undefined, ctx));
}

export function summarizeWaybill(
  waybill: Waybill,
  ctx?: TripContext,
  waybillCtx?: WaybillContext,
): WaybillTotals {
  const wbTrips = waybillCtx
    ? waybillCtx.tripsByWaybill.get(waybill.id) ?? []
    : tripRepo.byWaybill(waybill.id);
  const tripContext = waybillCtx ? waybillCtx.tripCtx : ctx;
  const trips = wbTrips.map((t) => summarizeTrip(t, tripContext));
  const refuelings = waybillCtx
    ? waybillCtx.refuelsByWaybill.get(waybill.id) ?? []
    : refuelRepo.byWaybill(waybill.id);
  const refueled = refuelings.reduce((s, r) => s + (r.volume ?? 0), 0);
  const vehicle = refs.vehicle(waybill.vehicle_id);
  const trailer = refs.vehicle(waybill.trailer_id);

  const mileage =
    waybill.odometer_in !== null && waybill.odometer_out !== null
      ? waybill.odometer_in - waybill.odometer_out
      : null;

  const consumed =
    waybill.fuel_in !== null && waybill.fuel_out !== null
      ? waybill.fuel_out + refueled - waybill.fuel_in
      : null;

  const avgConsumption =
    consumed !== null && mileage !== null && mileage > 0
      ? (consumed / mileage) * 100
      : null;

  const normConsumption =
    vehicle?.fuel_norm && mileage !== null ? (mileage * vehicle.fuel_norm) / 100 : null;

  const charged = trips.reduce((s, t) => s + t.amount, 0);
  const weight = trips.reduce((s, t) => s + t.totalWeight, 0);

  const errors: string[] = [];
  const warnings: string[] = [];

  if (waybill.odometer_in !== null && waybill.odometer_out !== null && waybill.odometer_in < waybill.odometer_out) {
    errors.push('Одометр при сдаче меньше одометра при выезде');
  }
  if (waybill.date_in && waybill.date_out && waybill.date_in < waybill.date_out) {
    errors.push('Дата сдачи раньше даты выезда');
  }
  // Пробег за лист зависит от числа перевозок: примерно 1000 км на перевозку
  // (чаще две — тогда около 2000 км). Пустой лист тоже не больше 2000 км.
  if (mileage !== null) {
    const mileageLimit = Math.max(2, trips.length) * 1000;
    if (mileage > mileageLimit) {
      warnings.push(`Пробег за лист больше ${mileageLimit} км — проверьте одометр`);
    }
  }
  if (consumed !== null && consumed < 0) warnings.push('Расход топлива получился отрицательным');
  if (waybill.status === 'closed' && (waybill.odometer_in === null || waybill.fuel_in === null)) {
    warnings.push('Лист закрыт без одометра или топлива при сдаче');
  }
  if (consumed !== null && normConsumption !== null && normConsumption > 0) {
    const diff = ((consumed - normConsumption) / normConsumption) * 100;
    if (diff > 15) warnings.push(`Перерасход топлива ${diff.toFixed(0)}% к норме`);
    if (diff < -15) warnings.push(`Экономия топлива ${Math.abs(diff).toFixed(0)}% к норме`);
  }
  for (const t of trips) {
    if (t.dateLoad && t.dateUnload && t.dateUnload < t.dateLoad) {
      errors.push(`Перевозка «${t.title}»: дата выгрузки раньше даты загрузки`);
    }
  }

  const vehicleTitle = vehicle ? `${vehicle.name}${vehicle.plate ? ' · ' + vehicle.plate : ''}` : 'Автомобиль не выбран';
  const trailerTitle = trailer ? `${trailer.name}${trailer.plate ? ' · ' + trailer.plate : ''}` : '';
  const periodLabel = waybill.date_in
    ? `${waybill.date_out} — ${waybill.date_in}`
    : `${waybill.date_out} — открыт`;

  return {
    waybill,
    trips,
    tripsCount: trips.length,
    mileage,
    refueled,
    refuelCount: refuelings.length,
    consumed,
    avgConsumption,
    normConsumption,
    charged,
    weight,
    errors,
    warnings,
    vehicleTitle,
    trailerTitle,
    periodLabel,
  };
}

export interface FinanceSummary {
  charged: number;
  paid: number;
  balance: number;
  /** Отчисления в семью: только по операциям «поступило», идут отдельной строкой */
  family: number;
  /** Осталось на руках: поступило минус отданное в семью */
  onHand: number;
}

export function summarizeFinance(month: string | null): FinanceSummary {
  const ops = month ? financeRepo.byMonth(month) : financeRepo.list();
  let charged = 0;
  let paid = 0;
  let family = 0;
  for (const o of ops) {
    if (o.kind === 'charge') charged += o.amount;
    else {
      paid += o.amount;
      family += Number(o.family) || 0;
    }
  }
  return { charged, paid, balance: charged - paid, family, onHand: paid - family };
}

/** Данные для автоподстановки при открытии нового путевого листа */
export function autoFillForNewWaybill(vehicleId: Id | null): {
  odometer_out: number | null;
  fuel_out: number | null;
  trailer_id: Id | null;
  vehicle_id: Id | null;
} {
  const last = waybillRepo.lastClosed(vehicleId);
  const link = vehicleId ? vehicleRepo.links(vehicleId)[0] : null;
  const openWaybill = waybillRepo.open()[0] ?? null;
  return {
    odometer_out: last?.odometer_in ?? null,
    fuel_out: last?.fuel_in ?? null,
    trailer_id: openWaybill?.trailer_id ?? link?.trailer_id ?? null,
    vehicle_id: vehicleId ?? last?.vehicle_id ?? null,
  };
}

/**
 * Тот же самый путевой лист на устройстве: тот же день выезда, то же состояние
 * (открыт или закрыт) и тот же автомобиль. Пустое поле автомобиля считаем совпадением:
 * его могли не заполнить, а лист от этого другим не становится.
 *
 * Нужно, чтобы один и тот же лист не заводился дважды — при заведении второго на этом же
 * устройстве и при подтягивании копии из облака с другого устройства.
 */
export function sameWaybill(
  like: Pick<Waybill, 'date_out' | 'status' | 'vehicle_id' | 'date_in'>,
): Waybill | null {
  if (!like.date_out) return null;
  const status = like.status || 'open';
  const vehicle = like.vehicle_id ?? '';
  const dateIn = like.date_in ?? '';
  for (const local of waybillRepo.list()) {
    if (local.date_out !== like.date_out || local.status !== status) continue;
    const localVehicle = local.vehicle_id ?? '';
    if (localVehicle !== vehicle && localVehicle !== '' && vehicle !== '') continue;
    if (status === 'closed' && (local.date_in ?? '') !== dateIn) continue;
    return local;
  }
  return null;
}

/** Действующий период автомобиля */
export function activePeriodLabel(vehicleId: Id): string {
  const p = vehicleRepo.periods(vehicleId)[0];
  if (!p) return '';
  return p.end_date ? `${p.start_date} — ${p.end_date}` : `${p.start_date} — сейчас`;
}

export function monthFromDate(iso: string | null | undefined): string {
  return (iso ?? '').slice(0, 7);
}
