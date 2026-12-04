import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  Confirm,
  DateInput,
  Empty,
  Field,
  Icon,
  KV,
  NumberInput,
  Page,
  Select,
  TextInput,
} from '../ui/components';
import { useApp } from '../store';
import { insertRow, refs, refuelRepo, softDelete, tripRepo, uid, updateRow, waybillRepo } from '../db/repo';
import { autoFillForNewWaybill, sameWaybill, summarizeWaybill } from '../lib/calc';
import { closeWaybill, reopenWaybill, vehicleTitle } from '../lib/actions';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, nowLocalIso, todayIso } from '../lib/format';
import { refuelKindLabel } from '../types';
import { TripCard } from './Home';
import { DocumentsCard } from '../ui/Documents';
import type { Waybill } from '../types';

export default function WaybillDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const revision = useApp((s) => s.revision);
  const settings = useApp((s) => s.settings);
  const touch = useApp((s) => s.touch);
  const notify = useApp((s) => s.notify);

  const [waybillId, setWaybillId] = useState(id);
  const [form, setForm] = useState<Waybill | null>(null);
  const [showExtra, setShowExtra] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** Создание листа идёт один раз: строгий режим запускает эффект дважды */
  /** Какой id эффект уже обработал: «new» не должен создавать запись дважды */
  const creating = useRef<string | null>(null);
  /** Лист на сегодня уже есть — спрашиваем, открыть его или завести второй */
  const [twin, setTwin] = useState<string | null>(null);

  function createWaybill(force = false) {
    const pre = autoFillForNewWaybill(settings.last_vehicle_id || null);
    const today = todayIso();
    if (!force) {
      const same = sameWaybill({ date_out: today, status: 'open', vehicle_id: pre.vehicle_id, date_in: null });
      if (same) {
        setTwin(same.id);
        return;
      }
    }
    const newId = uid();
    insertRow('waybills', {
      id: newId,
      number: '',
      name: `${today} — открыт`,
      date_out: today,
      odometer_out: pre.odometer_out,
      fuel_out: pre.fuel_out,
      vehicle_id: pre.vehicle_id,
      trailer_id: pre.trailer_id,
      status: 'open',
    });
    touch();
    setTwin(null);
    setWaybillId(newId);
    navigate(`/waybills/${newId}`, { replace: true });
  }

  // создание нового листа по маршруту /waybills/new
  useEffect(() => {
    if (id !== 'new') {
      setWaybillId(id);
      // Вернулись на существующую запись — при следующем «new» создаём заново
      creating.current = id;
      return;
    }
    if (creating.current === 'new') return;
    creating.current = 'new';
    const pre = autoFillForNewWaybill(settings.last_vehicle_id || null);
    const today = todayIso();
    const same = sameWaybill({ date_out: today, status: 'open', vehicle_id: pre.vehicle_id, date_in: null });
    if (same) {
      setTwin(same.id);
      return;
    }
    createWaybill(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const row = useMemo(() => waybillRepo.get(waybillId), [waybillId, revision]);

  useEffect(() => {
    if (row) setForm({ ...row });
  }, [row?.id, revision]); // eslint-disable-line react-hooks/exhaustive-deps

  const summary = useMemo(() => (row ? summarizeWaybill(row) : null), [row, revision]);

  const twinDialog = (
    <Confirm
      open={twin !== null}
      title="Лист на сегодня уже открыт"
      confirmLabel="Завести второй лист"
      cancelLabel="Открыть существующий"
      confirmVariant="primary"
      text="На этот день и эту машину уже есть открытый лист. Можно открыть его — или завести второй, если смена не одна за сутки."
      onCancel={() => {
        const id = twin;
        setTwin(null);
        if (id) navigate(`/waybills/${id}`, { replace: true });
        else navigate('/waybills');
      }}
      onConfirm={() => createWaybill(true)}
    />
  );

  if (!form || !summary) {
    return (
      <Page title="Путевой лист" onBack={() => navigate(-1)}>
        {twin === null ? <Empty text="Путевой лист не найден" /> : null}
        {twinDialog}
      </Page>
    );
  }

  const vehicles = refs.vehicles('tractor');
  const trailers = refs.vehicles('trailer');

  /**
   * Правка поля сразу ложится в базу: закрыть карточку, не нажав «Сохранить»,
   * больше не значит потерять введённый одометр или топливо.
   */
  function patch(next: Partial<Waybill>) {
    if (!form) return;
    setForm({ ...form, ...next });
    updateRow('waybills', form.id, next);
    touch();
  }

  function save() {
    if (!form) return;
    updateRow('waybills', form.id, {
      number: form.number,
      name: form.name,
      date_out: form.date_out,
      odometer_out: form.odometer_out,
      fuel_out: form.fuel_out,
      date_in: form.date_in,
      odometer_in: form.odometer_in,
      fuel_in: form.fuel_in,
      vehicle_id: form.vehicle_id,
      trailer_id: form.trailer_id,
      note: form.note,
    });
    if (form.vehicle_id) {
      useApp.getState().saveSetting('last_vehicle_id', form.vehicle_id);
      if (form.trailer_id) useApp.getState().saveSetting('last_trailer_id', form.trailer_id);
    }
    touch();
    notify('Путевой лист сохранён', 'ok');
    // Сохранили — карточка закрывается: кнопкой «крестик» больше ходить не надо
    navigate('/waybills');
  }

  function doClose() {
    if (!form) return;
    updateRow('waybills', form.id, {
      date_out: form.date_out,
      odometer_out: form.odometer_out,
      fuel_out: form.fuel_out,
      date_in: form.date_in,
      odometer_in: form.odometer_in,
      fuel_in: form.fuel_in,
      vehicle_id: form.vehicle_id,
      trailer_id: form.trailer_id,
    });
    const res = closeWaybill(form.id, settings);
    touch();
    notify(res.message, res.ok ? 'ok' : 'err');
    if (res.ok && res.charged > 0) {
      notify(`Начислено ${fmtMoney(res.charged, settings.currency)}`, 'ok');
    }
  }

  function doReopen() {
    reopenWaybill(form!.id);
    touch();
    notify('Лист снова открыт', 'info');
  }

  function addTrip() {
    const newTripId = uid();
    insertRow('trips', {
      id: newTripId,
      waybill_id: form!.id,
      cargo_type_id: null,
      weight: null,
      // Сумма считается по точкам; ручная правка в карточке её заменит
      amount: null,
      note: '',
      status: 'planned',
    });
    touch();
    navigate(`/trips/${newTripId}`);
  }

  function addRefuel() {
    const newId = uid();
    insertRow('refuelings', {
      id: newId,
      waybill_id: form!.id,
      date: nowLocalIso(),
      volume: 0,
      kind: 'barrel',
      station_id: null,
      note: '',
    });
    touch();
    navigate(`/refuelings/${newId}`);
  }

  function addCharge() {
    const newId = uid();
    insertRow('finance_ops', {
      id: newId,
      date: form!.date_in ?? todayIso(),
      kind: 'charge',
      amount: 0,
      pay_month: (form!.date_in ?? form!.date_out).slice(0, 7),
      waybill_id: form!.id,
      note: '',
      auto: 0,
    });
    touch();
    navigate(`/finance/${newId}`);
  }

  const refuelings = refuelRepo.byWaybill(waybillId);
  const charges = summary.trips;

  return (
    <Page
      title="Путевой лист"
      onBack={() => navigate(-1)}
      actions={
        <>
          <Button variant="danger" icon="trash" onClick={() => setConfirmDelete(true)} />
        </>
      }
    >
      {summary.errors.map((e) => (
        <div className="alert alert-err" key={e}>
          <Icon name="warning" />
          <span>{e}</span>
        </div>
      ))}
      {summary.warnings.map((w) => (
        <div className="alert alert-warn" key={w}>
          <Icon name="warning" />
          <span>{w}</span>
        </div>
      ))}

      <Card title={form.status === 'open' ? 'Лист открыт' : 'Лист закрыт'} actions={<Badge tone={form.status === 'open' ? 'warn' : 'neutral'}>{form.status === 'open' ? 'Открыт' : 'Закрыт'}</Badge>}>
        <div className="grid-3">
          <KV label="Пробег" value={summary.mileage === null ? '—' : `${fmtNumber(summary.mileage)} км`} />
          <KV label="Заправлено" value={`${fmtNumber(summary.refueled)} л`} />
          <KV
            label="Средний расход"
            value={summary.avgConsumption === null ? '—' : `${fmtNumber(summary.avgConsumption, 1)} л/100`}
          />
        </div>
        <div className="divider" />
        <div className="row">
          <Icon name="money" />
          <span className="muted small">Начислено по листу</span>
          <span style={{ flex: 1 }} />
          <b className="mono">{fmtMoney(summary.charged, settings.currency)}</b>
        </div>
      </Card>

      <Card title="Основное">
        <Field label="Дата выезда" required>
          <DateInput value={form.date_out} onChange={(v) => patch({ date_out: v ?? todayIso() })} />
        </Field>
        <Field label="Тягач / основной автомобиль" required>
          <Select
            value={form.vehicle_id}
            onChange={(v) => patch({ vehicle_id: v })}
            options={vehicles.map((v) => ({
              value: v.id,
              label: v.plate ? `${v.name} · ${v.plate}` : v.name,
              logo: v.logo,
            }))}
            placeholder="Не выбран"
          />
        </Field>
        <Field label="Одометр при выезде, км">
          <NumberInput value={form.odometer_out} onValue={(v) => patch({ odometer_out: v })} />
        </Field>
        <Field label="Топливо при выезде, л">
          <NumberInput value={form.fuel_out} onValue={(v) => patch({ fuel_out: v })} />
        </Field>
      </Card>

      <Card
        title="Завершение и дополнительные данные"
        actions={<Button variant="ghost" icon={showExtra ? 'up' : 'down'} onClick={() => setShowExtra(!showExtra)} />}
      >
        {showExtra ? (
          <>
            <Field label="Дата сдачи">
              <DateInput value={form.date_in} onChange={(v) => patch({ date_in: v })} />
            </Field>
            <Field label="Прицеп">
              <Select
                value={form.trailer_id}
                onChange={(v) => patch({ trailer_id: v })}
                options={trailers.map((v) => ({
                  value: v.id,
                  label: v.plate ? `${v.name} · ${v.plate}` : v.name,
                  logo: v.logo,
                }))}
                placeholder="Не выбран"
              />
            </Field>
            <Field label="Одометр при сдаче, км">
              <NumberInput value={form.odometer_in} onValue={(v) => patch({ odometer_in: v })} />
            </Field>
            <Field label="Топливо при сдаче, л">
              <NumberInput value={form.fuel_in} onValue={(v) => patch({ fuel_in: v })} />
            </Field>
            <Field label="Название">
              <TextInput value={form.name} onChange={(e) => patch({ name: e.target.value })} />
            </Field>
            <Field label="Номер листа">
              <TextInput value={form.number} onChange={(e) => patch({ number: e.target.value })} />
            </Field>
            <Field label="Примечания">
              <textarea
                className="input"
                rows={3}
                value={form.note}
                onChange={(e) => patch({ note: e.target.value })}
              />
            </Field>
          </>
        ) : (
          <div className="small muted">
            Дата сдачи: {fmtDate(form.date_in)} · Прицеп: {form.trailer_id ? vehicleTitle(form.trailer_id) : '—'}
          </div>
        )}
      </Card>

      <div className="form-actions">
        <Button variant="primary" block icon="check" onClick={save}>
          Сохранить
        </Button>

        <Button
          block
          icon="doc"
          onClick={async () => {
            try {
              const { exportWaybillPdf } = await import('../lib/backup');
              await exportWaybillPdf(form.id, settings);
            } catch (e) {
              notify(e instanceof Error ? e.message : 'Не удалось создать PDF', 'err');
            }
          }}
        >
          Печать путевого листа (PDF)
        </Button>

        {form.status === 'open' ? null : (
          <Button variant="ghost" block icon="refresh" onClick={doReopen}>
            Открыть лист заново
          </Button>
        )}
      </div>

      <div className="section-title">
        Поездки <span className="count">{summary.tripsCount}</span>
        <span style={{ flex: 1 }} />
        <Button icon="plus" onClick={addTrip}>
          Добавить
        </Button>
      </div>
      {charges.length === 0 ? (
        <Card>
          <Empty text="Поездок в листе нет" />
        </Card>
      ) : (
        <div className="stack">
          {charges.map((t) => (
            <TripCard key={t.trip.id} summary={t} onOpen={() => navigate(`/trips/${t.trip.id}`)} />
          ))}
        </div>
      )}

      <div className="section-title">
        Заправки <span className="count">{refuelings.length}</span>
        <span style={{ flex: 1 }} />
        <Button icon="plus" onClick={addRefuel}>
          Добавить
        </Button>
      </div>
      {refuelings.length === 0 ? (
        <Card>
          <Empty text="Заправок нет" />
        </Card>
      ) : (
        <div className="list">
          {refuelings.map((r) => (
            <button key={r.id} className="list-item" onClick={() => navigate(`/refuelings/${r.id}`)}>
              <span className="avatar">
                <Icon name="fuel" />
              </span>
              <span className="li-main">
                <span className="li-title">
                  {fmtNumber(r.volume)} л · {refuelKindLabel(r.kind)}
                </span>
                <span className="li-sub">{fmtDateTime(r.date)}</span>
              </span>
              <Icon name="nav" />
            </button>
          ))}
        </div>
      )}

      <div className="section-title">
        Начисления <span className="count">{summary.trips.filter((t) => t.status === 'charged').length}</span>
        <span style={{ flex: 1 }} />
        <Button icon="plus" onClick={addCharge}>
          Добавить
        </Button>
      </div>
      <Card>
        <div className="row">
          <Icon name="money" />
          <span className="muted small">Итого начислено</span>
          <span style={{ flex: 1 }} />
          <b className="mono">{fmtMoney(summary.charged, settings.currency)}</b>
        </div>
        <div className="small muted">
          Начисления создаются автоматически при закрытии листа, если все точки перевозки выполнены.
        </div>
      </Card>

      <Card>
        <DocumentsCard ownerTable="waybills" ownerId={form.id} title="Документы листа" />
      </Card>

      {/* Закрытие листа — плавающей кнопкой в правом нижнем углу экрана */}
      {form.status === 'open' ? (
        <button
          type="button"
          className="wb-fab"
          title="Закрыть путевой лист"
          aria-label="Закрыть путевой лист"
          onClick={doClose}
        >
          <Icon name="flag" size={24} />
          <span>Закрыть</span>
        </button>
      ) : null}

      <Confirm
        open={confirmDelete}
        title="Удалить путевой лист"
        text="Лист и его поездки будут скрыты из списков. Действие можно отменить только через восстановление из резервной копии."
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          softDelete('waybills', form.id);
          for (const t of tripRepo.byWaybill(form.id)) {
            softDelete('trips', t.id);
          }
          touch();
          setConfirmDelete(false);
          navigate('/waybills');
        }}
      />
      {twinDialog}
    </Page>
  );
}
