/**
 * Перехватчик ошибок отрисовки.
 *
 * Раньше любая ошибка в экране давала белый экран поверх живой базы: ни «назад»,
 * ни копии, ни объяснения. Теперь вместо него — понятный экран с тремя выходами:
 * перезапустить приложение, сохранить базу и открыть обмен данными. Данные при
 * этом никуда не деваются: база остаётся на устройстве.
 */

import React from 'react';
import { getDb } from '../db';
import { Icon } from './components';

interface State {
  error: Error | null;
  copied: 'idle' | 'busy' | 'done' | 'fail';
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null, copied: 'idle' };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Ошибка на экране', error, info.componentStack);
  }

  private reload = () => {
    window.location.reload();
  };

  private openData = () => {
    window.location.hash = '#/data';
    this.reload();
  };

  private saveBase = async () => {
    this.setState({ copied: 'busy' });
    try {
      const db = await getDb();
      await db.flush();
      await db.snapshot().catch(() => undefined);
      this.setState({ copied: 'done' });
    } catch {
      this.setState({ copied: 'fail' });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;

    const message = this.state.error.message || String(this.state.error);
    return (
      <div className="page-body">
        <div className="alert alert-err">
          <Icon name="warning" />
          <div>
            <b>Что-то пошло не так на этом экране</b>
            <div className="small">
              Данные на устройстве целы. Перезапустите приложение — и оно откроется снова. Если ошибка
              повторится, сохраните базу и вернитесь к копии в «Обмене данными».
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              {message}
            </div>
          </div>
        </div>
        <div className="stack-sm">
          <button className="btn btn-primary" onClick={this.reload}>
            Перезапустить
          </button>
          <button className="btn" onClick={() => void this.saveBase()} disabled={this.state.copied === 'busy'}>
            {this.state.copied === 'busy'
              ? 'Сохраняю…'
              : this.state.copied === 'done'
                ? 'База сохранена'
                : this.state.copied === 'fail'
                  ? 'Не удалось сохранить — откройте обмен данными'
                  : 'Сохранить базу на устройстве'}
          </button>
          <button className="btn" onClick={this.openData}>
            Обмен данными и копия
          </button>
        </div>
      </div>
    );
  }
}
