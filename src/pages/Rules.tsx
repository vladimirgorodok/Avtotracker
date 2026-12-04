/**
 * Правила заявок: «если погрузка Озон, то выгрузка Озон».
 *
 * Экран показывает то, чему приложение научилось на прошлых рейсах, и даёт
 * завести правило руками. Правила живут на устройстве (и уезжают в облако
 * вместе с остальными данными), приложение их не применяет втайне: в заявке
 * видно, что подставлено по правилу, и это можно изменить.
 */

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, Empty, Field, Icon, Page, Select } from '../ui/components';
import { useApp } from '../store';
import { refs } from '../db/repo';
import { fmtDate } from '../lib/format';
import {
  learnFromHistory,
  learnRule,
  listRules,
  removeRule,
  ruleText,
  setRuleEnabled,
  type LearnedSummary,
} from '../lib/rules';
import type { OrderRule } from '../types';

export default function RulesPage() {
  const navigate = useNavigate();
  const revision = useApp((s) => s.revision);
  const touch = useApp((s) => s.touch);
  const notify = useApp((s) => s.notify);

  const [kind, setKind] = useState<OrderRule['kind']>('unload');
  const [fromKind, setFromKind] = useState<'company' | 'place'>('company');
  const [fromName, setFromName] = useState('');
  const [toName, setToName] = useState('');
  const [learned, setLearned] = useState<LearnedSummary | null>(null);
  const [busy, setBusy] = useState(false);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rules = useMemo(() => listRules(), [revision]);
  const companies = useMemo(() => refs.companies(), [revision]);
  const places = useMemo(() => refs.places(), [revision]);
  const cargo = useMemo(() => refs.cargoTypes(), [revision]);

  const unloadRules = rules.filter((r) => r.kind === 'unload');
  const cargoRules = rules.filter((r) => r.kind === 'cargo');

  function save() {
    if (!fromName.trim() || !toName.trim()) {
      notify('Заполните, откуда и что подставлять', 'err');
      return;
    }
    learnRule({ kind, fromKind, fromName, toName, auto: false, note: 'заведено вручную' });
    setFromName('');
    setToName('');
    touch();
    notify('Правило сохранено', 'ok');
  }

  function learn() {
    setBusy(true);
    try {
      const res = learnFromHistory();
      touch();
      setLearned(res);
      notify(
        res.total > 0
          ? `Нашлось правил: ${res.total}`
          : 'Повторяющихся рейсов пока нет — правила появятся, когда наберётся история',
        res.total > 0 ? 'ok' : 'info',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page title="Правила заявок" onBack={() => navigate('/more')}>
      <Card title="Зачем это" actions={<Icon name="ai" />}>
        <div className="small muted">
          Правило — это подсказка для новой заявки. Например: «если погрузка Озон, то выгрузка
          тоже Озон». Когда заявка приходит без выгрузки, приложение поставит её само — а вы
          сможете поменять. То же с грузом: у знакомой погрузки подставится её типовой груз.
        </div>
        <div className="small muted">
          Приложение ничему не верит на слово: правила находятся по вашим же прошлым рейсам. Если
          рейс был один раз, правило не появится — это ещё не закономерность.
        </div>
        <Button icon="ai" disabled={busy} onClick={learn}>
          {busy ? 'Смотрю историю…' : 'Найти правила по истории рейсов'}
        </Button>
        {learned ? (
          <div className="alert alert-info">
            <Icon name="check" />
            <div>
              <b>
                {learned.total > 0
                  ? `Новых правил: ${learned.total}`
                  : 'Повторяющихся рейсов не нашлось'}
              </b>
              {learned.samples.length > 0 ? (
                <div className="small">{learned.samples.join(' · ')}</div>
              ) : null}
            </div>
          </div>
        ) : null}
      </Card>

      <Card title="Новое правило" actions={<Icon name="plus" />}>
        <Field label="Что подставлять">
          <Select
            key={`rule-kind-${kind}`}
            value={kind}
            onChange={(v) => setKind((v ?? 'unload') as OrderRule['kind'])}
            options={[
              { value: 'unload', label: 'Выгрузку (место)' },
              { value: 'cargo', label: 'Груз' },
            ]}
            placeholder="Выгрузку"
          />
        </Field>
        <Field label="Если погрузка — фирма или место">
          <Select
            key={`from-kind-${fromKind}`}
            value={fromKind}
            onChange={(v) => {
              setFromKind((v ?? 'company') as 'company' | 'place');
              setFromName('');
            }}
            options={[
              { value: 'company', label: 'По фирме' },
              { value: 'place', label: 'По месту' },
            ]}
            placeholder="По фирме"
          />
        </Field>
        <Field label={fromKind === 'company' ? 'Фирма погрузки' : 'Место погрузки'} required>
          {fromKind === 'company' ? (
            <Select
              key="rule-company"
              value={fromName || null}
              onChange={(v) => setFromName(v ?? '')}
              options={companies.map((c) => ({ value: c.name, label: c.name, logo: c.logo }))}
              placeholder="Выберите фирму"
            />
          ) : (
            <Select
              key="rule-place"
              value={fromName || null}
              onChange={(v) => setFromName(v ?? '')}
              options={places.map((p) => ({
                value: p.name,
                label: p.address ? `${p.name} · ${p.address}` : p.name,
                logo: refs.company(p.company_id)?.logo ?? '',
              }))}
              placeholder="Выберите место"
            />
          )}
        </Field>
        <Field
          label={kind === 'unload' ? 'Выгрузка — место' : 'Груз'}
          required
          hint={kind === 'cargo' ? 'подставится в новую заявку, если груз не указан' : undefined}
        >
          {kind === 'unload' ? (
            <Select
              key="rule-to-place"
              value={toName || null}
              onChange={(v) => setToName(v ?? '')}
              options={places.map((p) => ({
                value: p.name,
                label: p.address ? `${p.name} · ${p.address}` : p.name,
                logo: refs.company(p.company_id)?.logo ?? '',
              }))}
              placeholder="Выберите место"
            />
          ) : (
            <Select
              key="rule-to-cargo"
              value={toName || null}
              onChange={(v) => setToName(v ?? '')}
              options={cargo.map((c) => ({ value: c.name, label: c.name, logo: c.icon }))}
              placeholder="Выберите груз"
            />
          )}
        </Field>
        <Button variant="primary" icon="check" onClick={save}>
          Сохранить правило
        </Button>
      </Card>

      {rules.length === 0 ? (
        <Card>
          <Empty
            text="Правил пока нет"
            action={
              <Button icon="ai" onClick={learn}>
                Найти по истории
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className="section-title">
            Маршрут <span className="count">{unloadRules.length}</span>
          </div>
          {unloadRules.length === 0 ? (
            <Card>
              <div className="small muted">Правил про выгрузку пока нет.</div>
            </Card>
          ) : (
            <div className="list">
              {unloadRules.map((rule) => (
                <RuleRow key={rule.id} rule={rule} onChanged={touch} notify={notify} />
              ))}
            </div>
          )}

          <div className="section-title">
            Груз <span className="count">{cargoRules.length}</span>
          </div>
          {cargoRules.length === 0 ? (
            <Card>
              <div className="small muted">
                Правил про груз пока нет. Типовой груз места погрузки приложение и так берёт из
                справочника мест.
              </div>
            </Card>
          ) : (
            <div className="list">
              {cargoRules.map((rule) => (
                <RuleRow key={rule.id} rule={rule} onChanged={touch} notify={notify} />
              ))}
            </div>
          )}
        </>
      )}
    </Page>
  );
}

function RuleRow({
  rule,
  onChanged,
  notify,
}: {
  rule: OrderRule;
  onChanged: () => void;
  notify: (text: string, kind?: 'ok' | 'err' | 'info') => void;
}) {
  const enabled = Number(rule.enabled) !== 0;
  return (
    <div className="list-item rule-row">
      <span className="avatar avatar-info">
        <Icon name="route" size={18} />
      </span>
      <span className="li-main">
        <span className="li-title">{ruleText(rule)}</span>
        <span className="li-sub">
          {rule.hits > 0
            ? `встречалось ${rule.hits} ${rule.hits === 1 ? 'раз' : 'раза'}`
            : 'новое правило'}
          {Number(rule.auto) === 0 ? ' · заведено вручную' : ' · найдено по истории'}
          {` · с ${fmtDate(rule.created_at)}`}
        </span>
      </span>
      <Badge tone={enabled ? 'ok' : 'neutral'}>{enabled ? 'Работает' : 'Выключено'}</Badge>
      <Button
        icon={enabled ? 'close' : 'check'}
        title={enabled ? 'Выключить правило' : 'Включить правило'}
        onClick={() => {
          setRuleEnabled(rule.id, !enabled);
          onChanged();
          notify(enabled ? 'Правило выключено' : 'Правило включено', 'info');
        }}
      />
      <Button
        variant="danger"
        icon="trash"
        title="Удалить правило"
        onClick={() => {
          removeRule(rule.id);
          onChanged();
          notify('Правило удалено', 'info');
        }}
      />
    </div>
  );
}
