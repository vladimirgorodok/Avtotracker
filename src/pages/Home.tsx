import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Avatar,
  Badge,
  Button,
  Card,
  DateInput,
  defaultFilterMonth,
  Empty,
  Field,
  Icon,
  Modal,
  MonthPicker,
  NumberInput,
  SearchEntry,
  StatCard,
  StatGrid,
} from '../ui/components';
import { useApp } from '../store';
import { financeRepo, refs, tripRepo, updateRow, waybillRepo } from '../db/repo';
import { fmtDate, fmtMoney, fmtNumber, mapLink, monthKey, todayMonthKey, todayIso } from '../lib/format';
import { sortTrips, summarizeTrips, summarizeWaybill } from '../lib/calc';
import type { TripSummary } from '../lib/calc';
import { closeShiftPreview, closeShiftToday, refreshTripStatus } from '../lib/actions';
import type { TripPoint } from '../types';
import { SaveBadge } from '../ui/SaveBadge';

export default function Home({ onCreate }: { onCreate: () => void }) {
  const navigate = useNavigate();
  const revision = useApp((s) => s.revision);
  const settings = useApp((s) => s.settings);
  const touch = useApp((s) => s.touch);
  const notify = useApp((s) => s.notify);
  const [closeConfirm, setCloseConfirm] = useState(false);
  /** Что запишем при закрытии смены: подсказку можно поправить прямо в окне */
  const [closeForm, setCloseForm] = useState<{
    dateIn: string | null;
    odometerIn: number | null;
    fuelIn: number | null;
  } | null>(null);
  const [month, setMonth] = useState<string>(() => defaultFilterMonth());

  const data = useMemo(() => {
    // Открытых листов бывает несколько (забыли закрыть вчерашний, или в смену
    // завели второй) — показываем их все, иначе один теряется из виду
    const openWaybills = waybillRepo.open();
    const openWaybill = openWaybills[0] ?? null;
    const lastWaybill = openWaybill ?? waybillRepo.list()[0] ?? null;
    const openSummary = openWaybill ? summarizeWaybill(openWaybill) : null;
    const openSummaries = openWaybills.map((wb) => summarizeWaybill(wb));

    const financeOps = month ? financeRepo.byMonth(month) : financeRepo.list();
    const charged = financeOps.filter((o) => o.kind === 'charge').reduce((s, o) => s + o.amount, 0);
    const paid = financeOps.filter((o) => o.kind === 'payment').reduce((s, o) => s + o.amount, 0);
    const family = financeOps
      .filter((o) => o.kind === 'payment')
      .reduce((s, o) => s + (Number(o.family) || 0), 0);

    const trips = sortTrips(summarizeTrips(tripRepo.all()));
    const current = trips.find((t) => !t.completed && t.nextPoint) ?? null;
    const filtered = trips.filter((t) => {
      if (!month) return true;
      const wb = waybillRepo.get(t.trip.waybill_id);
      const key = monthKey(wb?.date_out ?? t.trip.created_at);
      return key === month;
    });

    return {
      openWaybill,
      openWaybills,
      lastWaybill,
      openSummary,
      openSummaries,
      charged,
      paid,
      family,
      onHand: paid - family,
      trips: filtered,
      // Сколько перевозок всего: по нему видно, что пусто из-за фильтра месяца
      totalTrips: trips.length,
      current,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, month]);

  /** Закрыть смену: дату, одометр и топливо подставляем сами, но их видно и можно поправить */
  function saveCloseShift() {
    const wb = data.openWaybill;
    if (!wb) return;
    setCloseConfirm(false);
    const res = closeShiftToday(wb.id, settings, closeForm ?? undefined);
    setCloseForm(null);
    touch();
    notify(res.message, res.ok ? 'ok' : 'err');
    if (res.ok && res.charged > 0) notify(`Начислено ${fmtMoney(res.charged, settings.currency)}`, 'ok');
    if (!res.ok) navigate(`/waybills/${wb.id}`);
  }

  function askCloseShift() {
    const wb = data.openWaybill;
    if (!wb) return;
    const preview = closeShiftPreview(wb.id);
    setCloseForm(
      preview
        ? { dateIn: preview.dateIn, odometerIn: preview.odometerIn, fuelIn: preview.fuelIn }
        : { dateIn: todayIso(), odometerIn: null, fuelIn: null },
    );
    setCloseConfirm(true);
  }

  /** Закрыть точку «сегодня»; после последней точки открываем карточку поездки для начисления. */
  function completePoint(point: TripPoint, tripId: string) {
    updateRow('trip_points', point.id, { fact_date: todayIso(), status: 'done' });
    refreshTripStatus(tripId);
    touch();
    const after = tripRepo.get(tripId);
    if (after && after.status !== 'planned') {
      notify('Поездка выполнена — сохраните начисление', 'ok');
      navigate(`/trips/${tripId}`);
    } else {
      notify('Точка выполнена', 'ok');
    }
  }

  const vehicle = refs.vehicle(data.lastWaybill?.vehicle_id ?? null);
  const trailer = refs.vehicle(data.lastWaybill?.trailer_id ?? null);

  return (
    <div className="page">
      <header className="topbar">
        <h1>Главная</h1>
        <SaveBadge />
      </header>
      <div className="page-body">
        <div className="filters">
          <Button
            variant={month ? 'soft' : 'primary'}
            icon={month ? 'check' : undefined}
            onClick={() => setMonth(month ? '' : todayMonthKey())}
          >
            {month ? 'Месяц' : 'Все'}
          </Button>
          <MonthPicker value={month} onChange={setMonth} />
        </div>
        <SearchEntry text="Поиск по всему: листы, поездки, справочники" onClick={() => navigate('/search')} />

        {data.current?.nextPoint ? (
          <NextPointCard
            summary={data.current}
            onOpen={() => navigate(`/trips/${data.current!.trip.id}`)}
            onDone={(p) => completePoint(p, data.current!.trip.id)}
          />
        ) : null}

        {/* Тягач и прицеп — как раньше: карточкой, чтобы обе машины были видны */}
        <Card
          title="Автомобиль и смена"
          actions={<Icon name="truck" />}
          className="clickable"
          onClick={() => navigate('/vehicles')}
        >
          {vehicle ? (
            <div className="stack-sm">
              <div className="row">
                <Avatar
                  tone="brand"
                  logo={vehicle.logo}
                  icon={vehicle.kind === 'tractor' ? 'truck' : 'box'}
                />
                <div className="li-main">
                  <div className="veh-name">{vehicle.name}</div>
                  <div className="veh-plate">{vehicle.plate || 'Номер не указан'}</div>
                </div>
                <Badge>Тягач</Badge>
              </div>
              {trailer ? (
                <div className="row">
                  <Avatar tone="accent" logo={trailer.logo} icon="box" />
                  <div className="li-main">
                    <div className="veh-name">{trailer.name}</div>
                    <div className="veh-plate">{trailer.plate || 'Номер не указан'}</div>
                  </div>
                  <Badge>Прицеп</Badge>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="muted small">Автомобиль ещё не добавлен</div>
          )}
        </Card>

        {data.openSummaries.length > 1 ? (
          <Card
            title="Ещё открытые листы"
            actions={<Badge tone="warn">{data.openSummaries.length - 1}</Badge>}
          >
            <div className="small muted">
              Открыто несколько листов — закройте лишние, иначе смена и итоги считаются не по тому листу.
            </div>
            <div className="list">
              {data.openSummaries.slice(1).map((s) => (
                <button
                  key={s.waybill.id}
                  className="list-item"
                  onClick={() => navigate(`/waybills/${s.waybill.id}`)}
                >
                  <Avatar tone="warn" icon="doc" />
                  <span className="li-main">
                    <span className="li-title">{fmtDate(s.waybill.date_out)} — открыт</span>
                    <span className="li-sub">
                      {s.vehicleTitle} · {s.tripsCount} перевозок
                    </span>
                  </span>
                  <Icon name="nav" />
                </button>
              ))}
            </div>
          </Card>
        ) : null}

        {data.openSummary ? (
          <Card
            title="Открытый путевой лист"
            actions={<Badge tone="warn">Открыт</Badge>}
            className="clickable wb-card"
            onClick={() => navigate(`/waybills/${data.openSummary!.waybill.id}`)}
          >
            <div style={{ fontWeight: 650, fontSize: 17 }}>
              {fmtDate(data.openSummary.waybill.date_out)} — открыт
            </div>
            <div className="grid-2 tight">
              <div className="kv">
                <div className="kv-label">Выезд</div>
                <div className="kv-value">{fmtDate(data.openSummary.waybill.date_out)}</div>
              </div>
              <div className="kv">
                <div className="kv-label">Одометр</div>
                <div className="kv-value mono">
                  {fmtNumber(data.openSummary.waybill.odometer_out)} км
                </div>
              </div>
              <div className="kv">
                <div className="kv-label">Топливо при выезде</div>
                <div className="kv-value mono">{fmtNumber(data.openSummary.waybill.fuel_out)} л</div>
              </div>
              <div className="kv">
                <div className="kv-label">Заправки</div>
                <div className="kv-value mono">{fmtNumber(data.openSummary.refueled)} л</div>
              </div>
            </div>
            {/* Кнопка закрытия — в правом нижнем углу карточки, как просил водитель */}
            <button
              type="button"
              className="shift-finish"
              title="Закрыть смену"
              aria-label="Закрыть смену"
              onClick={(e) => {
                e.stopPropagation();
                askCloseShift();
              }}
            >
              <Icon name="flag" size={22} />
            </button>
          </Card>
        ) : (
          <Card title="Путевой лист">
            <Empty text="Открытого путевого листа нет" action={<Button variant="primary" icon="plus" onClick={onCreate}>Создать</Button>} />
          </Card>
        )}

        {/* Три главных числа; «в семью» и «на руках» — в «Финансах», чтобы
            главная не превращалась в таблицу */}
        <StatGrid>
          <StatCard
            label="Начислено"
            tone="ok"
            icon="money"
            value={fmtMoney(data.charged, settings.currency)}
            onClick={() => navigate('/finance')}
          />
          <StatCard
            label="Оплачено"
            tone="info"
            icon="check"
            value={fmtMoney(data.paid, settings.currency)}
            onClick={() => navigate('/finance')}
          />
          <StatCard
            label="Остаток"
            tone={data.charged - data.paid > 0 ? 'err' : 'ok'}
            icon="money"
            value={fmtMoney(data.charged - data.paid, settings.currency)}
            onClick={() => navigate('/finance')}
          />
        </StatGrid>
        <div className="small muted home-money-note">
          В семью {fmtMoney(data.family, settings.currency)} · на руках{' '}
          {fmtMoney(data.onHand, settings.currency)}
          {month ? ' · за выбранный месяц' : ' · за всё время'}
          {' · '}
          <button
            type="button"
            className="link-btn"
            onClick={() => navigate('/finance')}
          >
            Все финансы
          </button>
        </div>

        <div className="section-title">
          Перевозки <span className="count">{data.trips.length}</span>
        </div>
        {data.trips.length === 0 ? (
          <Card>
            {month && data.totalTrips > 0 ? (
              <Empty
                text="За выбранный месяц перевозок нет"
                action={
                  <Button variant="primary" icon="check" onClick={() => setMonth('')}>
                    Показать все ({data.totalTrips})
                  </Button>
                }
              />
            ) : (
              <Empty text="Перевозок пока нет" />
            )}
          </Card>
        ) : (
          <div className="stack">
            {data.trips.slice(0, 6).map((t) => (
              <TripCard key={t.trip.id} summary={t} onOpen={() => navigate(`/trips/${t.trip.id}`)} />
            ))}
            {data.trips.length > 6 ? (
              <Button onClick={() => navigate('/trips')}>Все перевозки</Button>
            ) : null}
          </div>
        )}
      </div>

      <Modal
        open={closeConfirm}
        title="Закрыть смену?"
        onClose={() => setCloseConfirm(false)}
        footer={
          <>
            <Button onClick={() => setCloseConfirm(false)}>Отмена</Button>
            <Button variant="success" icon="check" onClick={saveCloseShift}>
              Закрыть смену
            </Button>
          </>
        }
      >
        <div className="small muted">
          Цифры подставлены по прошлой смене и перевозкам ({data.openSummary?.tripsCount ?? 0} в листе).
          Если они не сходятся — поправьте здесь же, в базу уйдёт именно то, что видно.
        </div>
        <Field label="Дата сдачи" required>
          <DateInput
            value={closeForm?.dateIn ?? todayIso()}
            onChange={(v) => setCloseForm((f) => (f ? { ...f, dateIn: v } : f))}
          />
        </Field>
        <Field label="Одометр при сдаче, км" hint="Если поле пустое, запись закроется без одометра — лучше вписать">
          <NumberInput
            value={closeForm?.odometerIn ?? null}
            onValue={(v) => setCloseForm((f) => (f ? { ...f, odometerIn: v } : f))}
            steppers
            step={10}
          />
        </Field>
        <Field label="Топливо при сдаче, л">
          <NumberInput
            value={closeForm?.fuelIn ?? null}
            onValue={(v) => setCloseForm((f) => (f ? { ...f, fuelIn: v } : f))}
            steppers
            step={10}
          />
        </Field>
      </Modal>
    </div>
  );
}

export function TripCard({ summary, onOpen }: { summary: TripSummary; onOpen: () => void }) {
  const settings = useApp((s) => s.settings);
  const wb = waybillRepo.get(summary.trip.waybill_id);
  const cargo = refs.cargoType(summary.trip.cargo_type_id ?? summary.firstLoad?.cargo_type_id ?? null);
  // Значок отражает ход поездки, а деньги — отдельная плашка: «Начислено» или «К начислению».
  const statusTone = summary.completed ? 'info' : 'warn';
  const statusLabel = summary.completed ? 'Выполнена' : 'В плане';

  return (
    <Card className="clickable" onClick={onOpen}>
      <div className="card-head">
        <Avatar tone={statusTone} icon="route" />
        <div className="li-main">
          <div className="li-title">
            {fmtDate(summary.dateLoad ?? wb?.date_out)} · {summary.title}
          </div>
          <div className="li-sub">
            {summary.pointsCount} точек · {fmtDate(wb?.date_out)}
          </div>
        </div>
        <Badge tone={statusTone}>{statusLabel}</Badge>
      </div>

      <div className="progress">
        <i style={{ width: `${Math.round(summary.progress * 100)}%` }} />
      </div>

      <div className="stack-sm">
        {summary.points.map((p) => {
          const place = refs.place(p.place_id);
          const company = refs.company(place?.company_id ?? null);
          return (
            <div key={p.id} className="row">
              <Badge tone={p.kind === 'load' ? 'info' : 'err'}>
                {p.kind === 'load' ? 'Погрузка' : 'Выгрузка'}
              </Badge>
              <div className="li-main">
                <div className="li-title small">{place?.name ?? 'Место не выбрано'}</div>
                <div className="li-sub">{company?.name ?? '—'}</div>
              </div>
              <div className="li-side">
                <span className="small muted">
                  {p.status === 'done' ? `Факт ${fmtDate(p.fact_date)}` : `План ${fmtDate(p.plan_date)}`}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="divider" />
      <div className="row wrap">
        <Badge>{cargo?.name ?? 'Груз не указан'}</Badge>
        <span className="small muted">Вес: {fmtNumber(summary.totalWeight)} кг</span>
        <span style={{ flex: 1 }} />
        <Badge tone={summary.charged ? 'ok' : 'warn'}>
          {summary.charged ? 'Начислено' : 'К начислению'} · {fmtMoney(summary.amount, settings.currency)}
        </Badge>
      </div>
    </Card>
  );
}

/**
 * Следующая точка текущей поездки: фирма с логотипом, данные места
 * (адрес, координаты, контакт, примечания — всё кликабельное) и кнопка «Выполнен».
 */
export function NextPointCard({
  summary,
  onOpen,
  onDone,
}: {
  summary: TripSummary;
  onOpen: () => void;
  onDone: (point: TripPoint) => void;
}) {
  const point = summary.nextPoint;
  if (!point) return null;
  const place = refs.place(point.place_id);
  const company = refs.company(place?.company_id ?? null);
  const left = summary.pointsCount - summary.doneCount;

  return (
    <Card
      title="Следующая точка"
      actions={
        <Badge tone={point.kind === 'load' ? 'info' : 'err'}>
          {point.kind === 'load' ? 'Погрузка' : 'Выгрузка'}
        </Badge>
      }
    >
      <div className="row">
        <Avatar tone={point.kind === 'load' ? 'info' : 'err'} logo={company?.logo} icon="box" />
        <div className="li-main">
          <div className="li-title">{place?.name ?? 'Место не выбрано'}</div>
          <div className="li-sub">{company?.name ?? 'Фирма не указана'}</div>
        </div>
        <div className="li-side">
          <span className="small muted">из {left}</span>
        </div>
      </div>

      <div className="grid-2">
        <div className="kv">
          <div className="kv-label">Плановая дата</div>
          <div className="kv-value">{fmtDate(point.plan_date)}</div>
        </div>
        <div className="kv">
          <div className="kv-label">Поездка</div>
          <div className="kv-value small">{summary.title}</div>
        </div>
      </div>

      <div className="row wrap">
        {place?.address ? (
          <a
            className="badge badge-info"
            href={mapLink(place.lat, place.lon, place.address, place.name)}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="nav" size={14} />
            {place.address}
          </a>
        ) : null}
        {place?.contact ? (
          <a className="badge badge-ok" href={`tel:${place.contact}`}>
            <Icon name="phone" size={14} />
            {place.contact}
          </a>
        ) : null}
        {place?.note ? <span className="small muted">{place.note}</span> : null}
        {point.note ? <span className="small muted">{point.note}</span> : null}
      </div>

      <div className="row">
        <Button variant="success" icon="check" onClick={() => onDone(point)}>
          Выполнен
        </Button>
        <Button icon="route" onClick={onOpen}>
          Открыть поездку
        </Button>
      </div>
    </Card>
  );
}
