/** Подписка на ход запуска: экран перерисовывается на каждом шаге */

import { useEffect, useState } from 'react';
import { bootState, onBootProgress, type BootState } from './boot';

export function useBootProgress(): BootState {
  const [state, setState] = useState<BootState>(bootState);
  useEffect(() => onBootProgress(setState), []);
  return state;
}
