import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as CapApp } from '@capacitor/app';
import { Button, Card, Field, Icon, NumberInput, Page, Select, TextInput } from '../ui/components';
import { applyTheme, applyViewMode, useApp } from '../store';
import { dbStats } from '../db/repo';
import { AiSettings } from '../ui/AiSettings';
import { hasAnyData, loadDemoData } from '../db/seed';
import { getDb } from '../db';
import { applySettingsFile, exportSettingsFile } from '../lib/backup';
import { fileToText, pickFile } from '../db/storage';
import type { AppPalette, AppTheme, ViewMode } from '../types';

export default function SettingsPage() {
  const navigate = useNavigate();
  const settings = useApp((s) => s.settings);
  const saveSetting = useApp((s) => s.saveSetting);
  const touch = useApp((s) => s.touch);
  const notify = useApp((s) => s.notify);
  const revision = useApp((s) => s.revision);
  const [appInfo, setAppInfo] = useState<{ version: string; build: string } | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stats = useMemo(() => dbStats(), [revision]);

  useEffect(() => {
    void CapApp.getInfo()
      .then((info) => setAppInfo({ version: info.version, build: info.build }))
      .catch(() => setAppInfo(null));
  }, []);

  /** Настройки файлом: после переустановки не надо ничего вводить заново */
  async function saveSettingsToFile() {
    try {
      await exportSettingsFile();
      notify('Файл настроек готов — сохраните его', 'ok');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Не удалось сохранить настройки', 'err');
    }
  }

  async function loadSettingsFromFile() {
    const file = await pickFile('.json,application/json');
    if (!file) return;
    try {
      const applied = applySettingsFile(await fileToText(file));
      useApp.getState().init();
      const fresh = useApp.getState().settings;
      applyTheme(fresh.theme, fresh.palette);
      notify(`Настройки восстановлены: ${applied}`, 'ok');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Не удалось прочитать файл настроек', 'err');
    }
  }

  return (
    <Page title="Настройки" onBack={() => navigate('/more')}>
      <Card title="Расчёт начисления" actions={<Icon name="money" />}>
        <Field label="Базовая сумма за перевозку" hint="Начисляется за первые точки маршрута">
          <NumberInput value={settings.base_amount} onValue={(v) => saveSetting('base_amount', v ?? 0)} />
        </Field>
        <Field label="Доплата за каждую точку сверх базовых">
          <NumberInput
            value={settings.extra_point_amount}
            onValue={(v) => saveSetting('extra_point_amount', v ?? 0)}
          />
        </Field>
        <Field label="Базовое количество точек" hint="Обычно 2: одна погрузка и одна выгрузка">
          <NumberInput value={settings.base_points} onValue={(v) => saveSetting('base_points', v ?? 2)} />
        </Field>
        <div className="alert alert-info">
          <Icon name="ai" />
          <span>
            Пример: {settings.base_amount} за {settings.base_points} точки, плюс {settings.extra_point_amount} за
            каждую следующую. За 4 точки получится{' '}
            {settings.base_amount + Math.max(0, 4 - settings.base_points) * settings.extra_point_amount}.
          </span>
        </div>
      </Card>

      <Card title="Отображение" actions={<Icon name="settings" />}>
        <Field label="Тема" hint="«Как в телефоне» переключается сама вместе с системной темой">
          <Select
            value={settings.theme}
            onChange={(v) => {
              const theme = (v ?? 'light') as AppTheme;
              saveSetting('theme', theme);
              applyTheme(theme, settings.palette);
            }}
            options={[
              { value: 'auto', label: 'Как в телефоне' },
              { value: 'light', label: 'Светлая' },
              { value: 'dark', label: 'Тёмная' },
            ]}
            placeholder="Светлая"
          />
        </Field>
        <Field label="Цветовая гамма" hint="Как на значке приложения или прежняя бирюзовая">
          <Select
            value={settings.palette}
            onChange={(v) => {
              const palette = (v ?? 'navy') as AppPalette;
              saveSetting('palette', palette);
              applyTheme(settings.theme, palette);
            }}
            options={[
              { value: 'navy', label: 'Тёмно-синяя' },
              { value: 'teal', label: 'Бирюзовая' },
            ]}
            placeholder="Тёмно-синяя"
          />
        </Field>
        <Field
          label="Вид"
          hint="Планшетный вид включается сам на широком экране в альбомной ориентации: меню уходит влево, записи идут в две колонки"
        >
          <Select
            value={settings.view_mode}
            onChange={(v) => {
              const mode = (v ?? 'auto') as ViewMode;
              saveSetting('view_mode', mode);
              applyViewMode(mode);
            }}
            options={[
              { value: 'auto', label: 'Автоматически, по экрану' },
              { value: 'phone', label: 'Телефон — узкая колонка' },
              { value: 'tablet', label: 'Планшет — широкий вид' },
            ]}
            placeholder="Как удобнее приложению"
          />
        </Field>
        <Field label="Обозначение валюты" hint="Оставьте пустым, чтобы показывать только числа">
          <TextInput
            value={settings.currency}
            onChange={(e) => saveSetting('currency', e.target.value)}
            placeholder="Например, ₽"
          />
        </Field>
      </Card>

      <Card title="ИИ-помощник" actions={<Icon name="ai" />}>
        <div className="small muted">
          Помощник видит сводку по вашим листам, перевозкам, топливу и деньгам. Ключ хранится только на
          устройстве, в коде приложения его нет.
        </div>
        <AiSettings />
        <Button icon="ai" onClick={() => navigate('/assistant')}>
          Открыть ИИ-помощника
        </Button>
      </Card>


      <Card title="Яндекс Диск" actions={<Icon name="upload" />}>
        <div className="small muted">
          Второй способ держать данные на всех устройствах: файлы лежат в вашем Яндекс Диске, ключи и
          регистрация не нужны. <b>Данные</b> уходят отдельным лёгким файлом, а <b>значки</b> и фотографии
          документов — поштучно, каждая своим файлом в папке облака. Работает с телефона, вход — по
          паролю приложения.
        </div>
        <Button icon="refresh" block onClick={() => navigate('/yadisk')}>
          Настроить Яндекс Диск
        </Button>
      </Card>

      <Card title="Обновление приложения" actions={<Icon name="download" />}>
        <div className="small muted">
          Приложение умеет проверять, нет ли на GitHub сборки новее, скачивать её и передавать системному
          установщику. Проверка идёт при запуске (не чаще раза в сутки) или вручную.
        </div>
        <Button icon="download" block onClick={() => navigate('/update')}>
          Проверить обновление
        </Button>
        <label className="row">
          <input
            type="checkbox"
            checked={Number(settings.update_auto) === 1}
            onChange={(e) => saveSetting('update_auto', e.target.checked ? 1 : 0)}
          />
          <span>Проверять обновления при запуске</span>
        </label>
      </Card>

      <Card title="Настройки в файле" actions={<Icon name="doc" />}>
        <div className="small muted">
          В файл попадает всё, что вы вводили руками: ставки, оформление, адрес и ключ ИИ-помощника,
          вход в Яндекс Диск. Справочники и поездки — это данные, они сохраняются в
          «Обмене данными» (полная копия). Перед переустановкой приложения или при смене телефона
          сохраните настройки в файл, после — загрузите из него.
        </div>
        <Button icon="download" onClick={() => void saveSettingsToFile()}>
          Сохранить настройки в файл
        </Button>
        <Button icon="upload" onClick={() => void loadSettingsFromFile()}>
          Загрузить настройки из файла
        </Button>
        <Button icon="copy" onClick={() => navigate('/data')}>
          Полная копия: данные и настройки
        </Button>
      </Card>

      <Card title="Данные и диагностика" actions={<Icon name="warning" />}>
        <div className="grid-2">
          <div className="kv">
            <div className="kv-label">Хранилище</div>
            <div className="kv-value small">{stats.storage}</div>
          </div>
          <div className="kv">
            <div className="kv-label">Версия приложения</div>
            <div className="kv-value small">
              {appInfo ? `${appInfo.version} (сборка ${appInfo.build})` : '—'}
            </div>
          </div>
          <div className="kv">
            <div className="kv-label">Версия схемы</div>
            <div className="kv-value">{stats.schemaVersion}</div>
          </div>
          <div className="kv">
            <div className="kv-label">Записей</div>
            <div className="kv-value">{stats.total}</div>
          </div>
          <div className="kv">
            <div className="kv-label">Размер</div>
            <div className="kv-value">{Math.max(1, Math.round(stats.sizeBytes / 1024))} КБ</div>
          </div>
        </div>
        <Button
          icon="plus"
          disabled={hasAnyData()}
          title={hasAnyData() ? 'Пример доступен только в пустой базе' : undefined}
          onClick={() => {
            const res = loadDemoData();
            touch();
            void getDb().then((db) => db.flush());
            notify(res.message, res.ok ? 'ok' : 'info');
          }}
        >
          Загрузить пример данных
        </Button>
        {hasAnyData() ? (
          <div className="field-hint">
            Пример загружается только в пустую базу: в рабочей он бы смешался с настоящими записями.
            Нужен пример — начните с чистой копии в «Обмене данными».
          </div>
        ) : null}
        <Button icon="share" onClick={() => navigate('/data')}>
          Экспорт и импорт
        </Button>
        <Button
          icon="refresh"
          onClick={() => {
            void getDb().then((db) => db.flush());
            notify('База сохранена', 'ok');
          }}
        >
          Сохранить базу сейчас
        </Button>
        <div className="small muted">Обновлений данных: {revision}</div>
      </Card>
    </Page>
  );
}
