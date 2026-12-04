import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  Confirm,
  DateInput,
  Empty,
  Field,
  NumberInput,
  Page,
  Select,
  TextInput,
} from '../ui/components';
import { useApp } from '../store';
import { financeRepo, insertRow, refs, softDelete, tripRepo, uid, updateRow, usedMonths } from '../db/repo';
import { fmtDate, monthLabel, payMonthChoices, prevMonthKey, todayIso } from '../lib/format';
import { FINANCE_KINDS, type FinanceOp } from '../types';

export default function FinanceDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const revision = useApp((s) => s.revision);
  const touch = useApp((s) => s.touch);
  const notify = useApp((s) => s.notify);

  const [opId, setOpId] = useState(id);
  const [form, setForm] = useState<FinanceOp | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** Какой id эффект уже обработал: «new» не должен создавать запись дважды */
  const creating = useRef<string | null>(null);

  useEffect(() => {
    if (id !== 'new') {
      setOpId(id);
      // Вернулись на существующую запись — при следующем «new» создаём заново
      creating.current = id;
      return;
    }
    if (creating.current === 'new') return;
    creating.current = 'new';
    {
      const newId = uid();
      const today = todayIso();
      insertRow('finance_ops', {
        id: newId,
        date: today,
        kind: 'payment',
        amount: 0,
        // Деньги обычно приходят за прошлый месяц — его и подставляем
        pay_month: prevMonthKey(),
        note: '',
        auto: 0,
        family: 0,
      });
      touch();
      setOpId(newId);
      navigate(`/finance/${newId}`, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const row = useMemo(() => financeRepo.get(opId), [opId, revision]);
  useEffect(() => {
    if (row) setForm({ ...row });
  }, [row?.id, revision]); // eslint-disable-line react-hooks/exhaustive-deps

  // Список месяцев для поля «Месяц оплаты» — по данным базы, без пустых
  // будущих месяцев: зарплату за ещё не наступивший год не начисляют.
  const payMonths = useMemo(() => {
    let withData: string[] = [];
    try {
      withData = usedMonths();
    } catch {
      withData = [];
    }
    return payMonthChoices(withData, form?.pay_month ?? '');
  }, [form?.pay_month, revision]);

  if (!form) {
    return (
      <Page title="Операция" onBack={() => navigate(-1)}>
        <Empty text="Операция не найдена" />
      </Page>
    );
  }

  const trips = tripRepo.all();

  /** Что сохранить у операции — одна и та же запись и для кнопки, и при правке поля */
  function payload(f: FinanceOp) {
    return {
      date: f.date,
      kind: f.kind,
      amount: f.amount,
      pay_month: f.pay_month,
      trip_id: f.trip_id,
      note: f.note,
      family: f.kind === 'payment' ? Number(f.family) || 0 : 0,
    };
  }

  /**
   * «Месяц оплаты» — это месяц, к которому относится зарплата. Для операции
   * «начислено» он означает месяц работы и меняется вместе с датой: раньше
   * начисление за 31 декабря оставалось в декабре, даже если дата стала 1 января.
   * Для «поступило» месяц оплаты свой: деньги приходят за прошлый месяц, и
   * трогать его при смене даты поступления нельзя.
   */
  function withMonth(f: FinanceOp): FinanceOp {
    if (f.kind !== 'charge') return f;
    return { ...f, pay_month: f.date.slice(0, 7) };
  }

  function save() {
    if (!form) return;
    updateRow('finance_ops', form.id, payload(form));
    touch();
    notify('Операция сохранена', 'ok');
    navigate('/finance');
  }

  /**
   * Изменить поле и сразу записать. Кнопка «Сохранить» остаётся для наглядности,
   * но правка не потеряется, даже если закрыть карточку сразу после ввода.
   */
  function edit(patch: Partial<FinanceOp>) {
    if (!form) return;
    const next = withMonth({ ...form, ...patch });
    setForm(next);
    updateRow('finance_ops', form.id, payload(next));
    touch();
  }

  return (
    <Page
      title="Операция"
      onBack={() => navigate(-1)}
      actions={
        <>
          <Button variant="danger" icon="trash" onClick={() => setConfirmDelete(true)} />
        </>
      }
    >
      <Card>
        <Field label="Дата операции" required>
          <DateInput
            value={form.date}
            onChange={(v) => edit({ date: v ?? todayIso() })}
          />
        </Field>
        <Field label="Тип операции" required>
          <Select
            value={form.kind}
            onChange={(v) => {
              const kind = (v ?? 'charge') as FinanceOp['kind'];
              edit({ kind, pay_month: kind === 'charge' ? form.date.slice(0, 7) : form.pay_month });
            }}
            options={FINANCE_KINDS}
            placeholder="Начислено"
          />
        </Field>
        <Field label={form.kind === 'charge' ? 'Сумма начислено' : 'Сумма поступило'} required>
          <NumberInput value={form.amount} onValue={(v) => edit({ amount: v ?? 0 })} steppers step={500} />
        </Field>
        {form.kind === 'payment' ? (
          <Field
            label="В семью"
            hint="Отчисление из этого поступления; своей даты у него нет"
          >
            <NumberInput
              value={form.family}
              onValue={(v) => edit({ family: v ?? 0 })}
              steppers
              step={500}
            />
          </Field>
        ) : null}
        <Field label="Месяц оплаты" hint="К какому месяцу относится зарплата">
          <Select
            value={form.pay_month}
            onChange={(v) => edit({ pay_month: v })}
            options={payMonths.map((m) => ({ value: m, label: monthLabel(m) }))}
            placeholder="Не указан"
          />
        </Field>
        <Field label="Перевозка" hint="Необязательно">
          <Select
            value={form.trip_id}
            onChange={(v) => edit({ trip_id: v })}
            options={trips.map((t) => {
              const pts = tripRepo.points(t.id);
              const from = refs.place(pts[0]?.place_id ?? null)?.name ?? '—';
              const to = refs.place(pts[pts.length - 1]?.place_id ?? null)?.name ?? '—';
              return { value: t.id, label: `${from} → ${to}` };
            })}
            placeholder="Без привязки"
          />
        </Field>
        <Field label="Примечания">
          <TextInput value={form.note} onChange={(e) => edit({ note: e.target.value })} />
        </Field>
        <div className="small muted">
          Создано: {fmtDate(form.created_at.slice(0, 10))}
          {form.auto ? ' · автоматически при начислении' : ''}
          {' · правки сохраняются сами'}
        </div>
      </Card>

      <div className="form-actions">
        <Button variant="primary" block icon="check" onClick={save}>
          Сохранить
        </Button>
      </div>

      <Confirm
        open={confirmDelete}
        title="Удалить операцию"
        text="Операция будет скрыта из списков."
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          softDelete('finance_ops', form.id);
          touch();
          setConfirmDelete(false);
          navigate('/finance');
        }}
      />
    </Page>
  );
}
