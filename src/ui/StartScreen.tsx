/**
 * Экран запуска. Заменяет собой прежнюю заставку: приложение сразу показывает
 * этот экран, а не тратит секунды на отдельную анимацию.
 *
 * Внизу — что происходит сейчас и полоса прогресса: подготовка базы, затем
 * (если облако настроено) обмен с Яндекс Диском. Обмен виден целиком, его
 * можно пропустить; при ошибке — повторить или открыть приложение без обмена.
 * Закрывается сам, как только всё готово.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getDb } from '../db';
import { reportBoot } from '../lib/boot';
import { TruckMark } from './TruckMark';
import { useBootProgress } from '../lib/useBootProgress';
import { plural } from '../lib/format';
import { autoSyncWanted, startSync } from '../lib/yadisk-auto';
import { applyStatusBarLightIcons, applyStatusBarTheme, useApp } from '../store';

type Phase = 'base' | 'cloud' | 'done' | 'error';

interface Step {
  key: string;
  title: string;
  state: 'wait' | 'run' | 'done' | 'skip' | 'err';
  note?: string;
}

const PLAN = [
  { key: 'base', title: 'Данные на устройстве' },
  { key: 'cloud', title: 'Обмен с Яндекс Диском' },
];

/** Сколько экран держится на виду: иначе при быстром запуске он мигал бы */
const MIN_MS = 700;

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function StartScreen({ onDone }: { onDone: () => void }) {
  const [phase, setPhase] = useState<Phase>('base');
  const [text, setText] = useState('Начинаю работу');
  const [percent, setPercent] = useState(4);
  /** Что делает база прямо сейчас: «Читаю данные с устройства» и т. п. */
  const boot = useBootProgress();
  const [steps, setSteps] = useState<Step[]>(
    PLAN.map((p) => ({ ...p, state: 'wait' as const })),
  );
  const [seconds, setSeconds] = useState(0);
  const [trouble, setTrouble] = useState('');
  const [attempt, setAttempt] = useState(0);
  const startedFor = useRef(-1);
  const opened = useRef(false);
  const cancelled = useRef(false);

  const finish = useCallback(() => {
    if (opened.current) return;
    opened.current = true;
    onDone();
  }, [onDone]);

  const put = useCallback((key: string, state: Step['state'], note?: string) => {
    setSteps((prev) =>
      prev.map((s) => (s.key === key ? { ...s, state, ...(note !== undefined ? { note } : {}) } : s)),
    );
  }, []);

  /** Счётчик времени: по нему видно, что обмен идёт, а не завис */
  useEffect(() => {
    if (phase === 'done' || phase === 'error') return;
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [phase]);

  // Значки строки состояния светлые: фон экрана тёмный
  useEffect(() => {
    applyStatusBarLightIcons();
    return () => applyStatusBarTheme(useApp.getState().settings.theme);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Строгий режим запускает эффект дважды — работу начинаем один раз
    if (startedFor.current === attempt) return;
    startedFor.current = attempt;
    cancelled.current = false;
    setTrouble('');
    setPhase('base');
    setText('Начинаю работу');
    setPercent(4);
    setSeconds(0);
    setSteps(PLAN.map((p) => ({ ...p, state: 'wait' as const })));

    void (async () => {
      const at = Date.now();
      put('base', 'run', 'Готовлю базу');
      // Пока база читается, полоса должна ползти: иначе на медленном телефоне
      // экран выглядит застывшим на 4%
      const creep = setInterval(() => {
        setPercent((p) => (p < 52 ? p + 1 : p));
      }, 180);
      try {
        const db = await getDb();
        reportBoot('Проверяю данные', 58);
        clearInterval(creep);
        setText('Проверяю данные');
        setPercent(58);
        const rows = db.rowCount();
        put(
          'base',
          'done',
          rows > 0 ? `${rows} ${plural(rows, 'запись', 'записи', 'записей')}` : 'Записей пока нет',
        );
      } catch (e) {
        clearInterval(creep);
        setTrouble(reason(e));
        put('base', 'err', reason(e));
        setPhase('error');
        return;
      }

      if (cancelled.current) return;

      // Облако: свои изменения выгружаем, чужую свежую копию забираем
      if (!autoSyncWanted()) {
        put('cloud', 'skip', 'Облако не настроено');
        setPercent(100);
        setText('Всё готово');
        setPhase('done');
        await wait(Math.max(0, MIN_MS - (Date.now() - at)));
        finish();
        return;
      }

      setPhase('cloud');
      put('cloud', 'run', 'Сверяюсь с облаком');
      setText('Сверяюсь с облаком');
      setPercent(66);
      try {
        const res = await startSync((stage) => {
          setText(stage.text);
          // Обмен показываем честно: полоса ползёт, пока идёт дело
          setPercent((p) => Math.min(94, p + 3));
        });
        put('cloud', res.action === 'off' ? 'skip' : 'done', res.text);
        setPercent(100);
      } catch (e) {
        setTrouble(reason(e));
        put('cloud', 'err', reason(e));
        setPhase('error');
        return;
      }

      if (cancelled.current) return;
      setText('Всё готово');
      setPhase('done');
      await wait(Math.max(0, MIN_MS - (Date.now() - at)));
      finish();
    })();
  }, [attempt, put, finish]);

  /** Открыть приложение, не дожидаясь обмена */
  const skip = useCallback(() => {
    cancelled.current = true;
    finish();
  }, [finish]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  const busy = phase === 'base' || phase === 'cloud';
  const title =
    phase === 'error'
      ? 'Запуск не удался'
      : phase === 'base'
        ? 'Готовлю данные'
        : phase === 'cloud'
          ? 'Проверяю и обновляю'
          : 'Готово';

  return (
    <div className="boot-screen" role="dialog" aria-modal="true" aria-label="Запуск приложения">
      <div className="boot-body">
        {/* Фура едет: колёса крутятся, под ней бежит разметка */}
        <div className="boot-road" aria-hidden="true">
          <div className="boot-truck">
            <TruckMark />
          </div>
          <span className="boot-road-dash" />
        </div>

        <div className="boot-mark" aria-hidden="true">
          <span className="boot-mark-title">АвтоБаза</span>
          <span className="boot-mark-sub">Путевые листы, перевозки, топливо</span>
        </div>

        <div className="boot-steps">
          {steps.map((s) => (
            <div key={s.key} className={`boot-step boot-step-${s.state}`}>
              <span className="boot-step-dot" />
              <span className="boot-step-text">
                <b>{s.title}</b>
                {s.note ? <span>{s.note}</span> : null}
              </span>
            </div>
          ))}
        </div>

        {trouble ? (
          <div className="boot-error">
            <b>{title}</b>
            <span>{trouble}</span>
            <span className="boot-error-hint">
              Данные на устройстве целы. Можно повторить или открыть приложение без обмена.
            </span>
          </div>
        ) : null}

        <div className="boot-actions">
          {phase === 'error' ? (
            <>
              <button className="btn btn-primary" onClick={retry}>
                Повторить
              </button>
              <button className="btn" onClick={skip}>
                Открыть приложение
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* Низ экрана: что происходит и прогресс */}
      <div className="boot-foot">
        <div className="boot-foot-row">
          <span className="boot-foot-text">
            {trouble ? 'Запуск остановлен' : phase === 'base' ? boot.text : text}
          </span>
          <span className="boot-foot-percent">
            {trouble ? '' : `${Math.round(phase === 'base' ? Math.max(percent, boot.percent) : percent)}%`}
          </span>
        </div>
        <div
          className="boot-bar"
          role="progressbar"
          aria-valuenow={Math.round(percent)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span
            style={{
              width: `${Math.max(
                2,
                Math.round(phase === 'base' ? Math.max(percent, boot.percent) : percent),
              )}%`,
            }}
          />
        </div>
        <div className="boot-foot-actions">
          {busy && seconds >= 3 ? <span className="boot-foot-timer">идёт {seconds} с</span> : null}
          {busy ? (
            <button className="boot-skip" onClick={skip}>
              Пропустить
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
