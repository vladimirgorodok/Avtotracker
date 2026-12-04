import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Button, Card, defaultFilterMonth, Empty, Icon, MonthPicker, SearchBar, StatCard, StatGrid, Tabs } from '../ui/components';
import { useApp } from '../store';
import { financeRepo, refs, tripRepo, waybillRepo } from '../db/repo';
import { fmtDate, fmtMoney, plural, todayMonthKey } from '../lib/format';
import { summarizeFinance } from '../lib/calc';
import { FINANCE_KINDS } from '../types';
import { SaveBadge } from '../ui/SaveBadge';

export default function Finance() {
  const navigate = useNavigate();
  const revision = useApp((s) => s.revision);
  const settings = useApp((s) => s.settings);
  const [month, setMonth] = useState<string>(() => defaultFilterMonth());
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | 'charge' | 'payment'>('all');

  const ops = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const base = month ? financeRepo.byMonth(month) : financeRepo.list();
    return base
      .filter((o) => (kind === 'all' ? true : o.kind === kind))
      .filter((o) => {
        if (!needle) return true;
        // Ищем по тому, что видно в списке: сумма, дата, примечание, а также
        // фирма/место перевозки и машина листа — по ним деньги и ищут
        const trip = o.trip_id ? tripRepo.get(o.trip_id) : null;
        const points = trip ? tripRepo.points(trip.id) : [];
        const places = points
          .map((p) => refs.place(p.place_id)?.name ?? '')
          .join(' ');
        const waybill = o.waybill_id ? waybillRepo.get(o.waybill_id) : null;
        const vehicle = waybill ? refs.vehicle(waybill.vehicle_id) : null;
        const hay = [
          o.note,
          o.amount,
          o.date,
          o.pay_month ?? '',
          places,
          vehicle?.name ?? '',
          vehicle?.plate ?? '',
        ].join(' ');
        return hay.toLowerCase().includes(needle);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, month, search, kind]);

  const totals = useMemo(() => summarizeFinance(month || null), [month, revision]);

  /** Сколько операций всего: по нему видно, что пусто из-за фильтра месяца */
  const totalAll = useMemo(() => {
    return financeRepo.list().length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);

  return (
    <div className="page">
      <header className="topbar">
        <h1>Финансы</h1>
        <SaveBadge />
        <div className="topbar-actions">
          <Button variant="soft" icon="plus" onClick={() => navigate('/finance/new')} />
        </div>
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
        <SearchBar value={search} onChange={setSearch} />

        <StatGrid>
          <StatCard label="Начислено" tone="ok" icon="money" value={fmtMoney(totals.charged, settings.currency)} />
          <StatCard label="Оплачено" tone="info" icon="check" value={fmtMoney(totals.paid, settings.currency)} />
          <StatCard
            label="В семью"
            tone="warn"
            icon="family"
            value={fmtMoney(totals.family, settings.currency)}
          />
          <StatCard
            label="На руках"
            tone="ok"
            icon="money"
            value={fmtMoney(totals.onHand, settings.currency)}
          />
          <StatCard
            label="Остаток"
            tone={totals.balance > 0 ? 'err' : 'ok'}
            icon="money"
            value={fmtMoney(totals.balance, settings.currency)}
          />
        </StatGrid>

        <Tabs
          value={kind}
          onChange={setKind}
          items={[
            { value: 'all', label: 'Все' },
            { value: 'charge', label: 'Начислено' },
            { value: 'payment', label: 'Оплачено' },
          ]}
        />

        <div className="row">
          <span className="small muted">
            {ops.length} {plural(ops.length, 'операция', 'операции', 'операций')} за период
          </span>
          <span style={{ flex: 1 }} />
          <Button icon="plus" variant="primary" onClick={() => navigate('/finance/new')}>
            Добавить
          </Button>
        </div>

        {ops.length === 0 ? (
          <Card>
            {month && totalAll > 0 ? (
              <Empty
                text="За выбранный месяц операций нет"
                action={
                  <Button variant="primary" icon="check" onClick={() => setMonth('')}>
                    Показать все ({totalAll})
                  </Button>
                }
              />
            ) : (
              <Empty text="Операций нет" />
            )}
          </Card>
        ) : (
          <div className="list">
            {ops.map((o) => {
              const label = FINANCE_KINDS.find((k) => k.value === o.kind)?.label ?? '';
              const trip = o.trip_id ? tripRepo.get(o.trip_id) : null;
              const tripPoints = trip ? tripRepo.points(trip.id) : [];
              const from = refs.place(tripPoints[0]?.place_id ?? null)?.name ?? '';
              const to = refs.place(tripPoints[tripPoints.length - 1]?.place_id ?? null)?.name ?? '';
              return (
                <button
                  key={o.id}
                  className={`list-item ${o.kind === 'charge' ? 'tone-charge' : 'tone-payment'}`}
                  onClick={() => navigate(`/finance/${o.id}`)}
                >
                  <Avatar
                    tone={o.kind === 'charge' ? 'ok' : 'info'}
                    icon={o.kind === 'charge' ? 'receipt' : 'money'}
                  />
                  <span className="li-main">
                    <span className="li-title">
                      {label} · {fmtMoney(o.amount, settings.currency)}
                    </span>
                    <span className="li-sub">
                      {fmtDate(o.date)} · {o.note || (from ? `${from} → ${to}` : 'Без описания')}
                      {o.kind === 'payment' && Number(o.family) > 0
                        ? ` · в семью ${fmtMoney(Number(o.family), settings.currency)}`
                        : ''}
                    </span>
                  </span>
                  {o.auto ? <Icon name="ai" size={16} /> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
