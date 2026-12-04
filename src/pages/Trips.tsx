import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, defaultFilterMonth, Empty, MonthPicker, SearchBar, Tabs } from '../ui/components';
import { useApp } from '../store';
import { refs, tripRepo, waybillRepo } from '../db/repo';
import { summarizeTrips, sortTrips } from '../lib/calc';
import type { TripSummary } from '../lib/calc';
import { monthKey, todayMonthKey, plural } from '../lib/format';
import { TripCard } from './Home';
import { SaveBadge } from '../ui/SaveBadge';

type Tab = 'all' | 'planned' | 'done' | 'charged';

export default function Trips() {
  const navigate = useNavigate();
  const revision = useApp((s) => s.revision);
  const [month, setMonth] = useState<string>(() => defaultFilterMonth());
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<Tab>('all');

  /** Сколько перевозок есть всего: по нему видно, что пусто из-за фильтра месяца */
  const totalAll = useMemo(() => {
    return summarizeTrips(tripRepo.all()).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);

  const items = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const matchesTab = (t: TripSummary) => {
      if (tab === 'all') return true;
      if (tab === 'planned') return !t.completed;
      if (tab === 'done') return t.completed;
      return t.charged;
    };
    return sortTrips(
      summarizeTrips(tripRepo.all())
        .filter((t) => {
          const wb = waybillRepo.get(t.trip.waybill_id);
          if (month && monthKey(wb?.date_out ?? t.trip.created_at) !== month) return false;
          if (!matchesTab(t)) return false;
          if (!needle) return true;
          const cargo = refs.cargoType(t.trip.cargo_type_id)?.name ?? '';
          return (
            t.title.toLowerCase().includes(needle) ||
            cargo.toLowerCase().includes(needle) ||
            t.points.some((p) => (refs.place(p.place_id)?.name ?? '').toLowerCase().includes(needle))
          );
        }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, month, search, tab]);

  return (
    <div className="page">
      <header className="topbar">
        <h1>Поездки</h1>
        <SaveBadge />
        <div className="topbar-actions">
          <Button variant="soft" icon="plus" onClick={() => navigate('/trips/new')} />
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
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          items={[
            { value: 'all', label: 'Все' },
            { value: 'planned', label: 'В плане' },
            { value: 'done', label: 'Выполнены' },
            { value: 'charged', label: 'Начислены' },
          ]}
        />

        <div className="small muted">
          {items.length} {plural(items.length, 'перевозка', 'перевозки', 'перевозок')}
        </div>

        {items.length === 0 ? (
          <Card>
            {month && totalAll > 0 ? (
              <Empty
                text="За выбранный месяц перевозок нет"
                action={
                  <Button variant="primary" icon="check" onClick={() => setMonth('')}>
                    Показать все ({totalAll})
                  </Button>
                }
              />
            ) : (
              <Empty text="Перевозок нет" action={<Button variant="primary" icon="plus" onClick={() => navigate('/trips/new')}>Добавить</Button>} />
            )}
          </Card>
        ) : (
          <div className="stack">
            {items.map((t) => (
              <TripCard key={t.trip.id} summary={t} onOpen={() => navigate(`/trips/${t.trip.id}`)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
