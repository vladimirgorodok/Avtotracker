/**
 * Память прокрутки.
 *
 * Список на сотни записей открывали, листали, уходили в карточку — и, вернувшись,
 * оказывались в самом верху, хотя искали конкретную строку. Запоминаем место для
 * каждого экрана и возвращаем его при возврате; при переходе в новый экран
 * начинаем сверху, как в обычном приложении.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const positions = new Map<string, number>();

export function ScrollMemory({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const previous = useRef(pathname);

  useEffect(() => {
    const from = previous.current;
    // Уходя со старого экрана, запоминаем, где стояли
    positions.set(from, window.scrollY);
    previous.current = pathname;

    if (navigationType === 'POP') {
      // «Назад»: возвращаемся туда, где были
      const y = positions.get(pathname) ?? 0;
      requestAnimationFrame(() => window.scrollTo(0, y));
    } else {
      window.scrollTo(0, 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, navigationType]);

  return <>{children}</>;
}
