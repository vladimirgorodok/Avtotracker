/** Глобальное состояние приложения: настройки, справочники, уведомления. */

import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { create } from 'zustand';
import { getSettings, setSetting } from './db/repo';
import { DEFAULT_SETTINGS, type AppPalette, type AppSettings, type AppTheme, type ViewMode } from './types';

export interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'err' | 'info';
}

interface AppState {
  ready: boolean;
  settings: AppSettings;
  /** Меняется при любом изменении данных, чтобы списки перечитались */
  revision: number;
  toasts: Toast[];
  /** База на устройстве не читается — предупреждение держится на экране */
  dataWarning: string | null;
  init: () => void;
  patch: (p: Partial<AppSettings>) => void;
  saveSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  touch: () => void;
  notify: (text: string, kind?: Toast['kind']) => void;
  dismiss: (id: number) => void;
  setDataWarning: (text: string | null) => void;
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  revision: 0,
  toasts: [],
  dataWarning: null,

  init: () => set({ settings: getSettings(), ready: true }),

  setDataWarning: (text) => set({ dataWarning: text }),

  patch: (p) => set({ settings: { ...get().settings, ...p } }),

  saveSetting: (key, value) => {
    setSetting(key, value as string | number);
    set({ settings: { ...get().settings, [key]: value } });
  },

  touch: () => set({ revision: get().revision + 1 }),

  notify: (text, kind = 'info') => {
    const id = Date.now() + Math.random();
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => get().dismiss(id), 3200);
  },

  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

/**
 * Тема «как в системе»: светлая или тёмная по настройке телефона. Значение
 * пересчитывается на каждой смене системной темы, поэтому приложение не
 * остаётся светлым в тёмное время суток.
 */
export function systemTheme(): 'light' | 'dark' {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  } catch {
    return 'light';
  }
}

/** Какую тему рисовать: выбранную вручную или системную */
export function resolveTheme(theme: AppTheme): 'light' | 'dark' {
  return theme === 'auto' ? systemTheme() : theme;
}

/** Применить тему и цветовую гамму к документу */
export function applyTheme(theme: AppTheme, palette: AppPalette = 'navy') {
  document.documentElement.dataset.theme = resolveTheme(theme);
  document.documentElement.dataset.palette = palette;
  document.documentElement.dataset.themeMode = theme;
}

/**
 * Экран под планшетный вид: широкий и в альбомной ориентации.
 * У телефона в альбомной ориентации высота маленькая — там остаётся обычный вид,
 * иначе меню-рельса не помещается.
 */
export function tabletScreen(width: number, height: number): boolean {
  return width >= 900 && height >= 500 && width > height;
}

/**
 * Вид приложения: в 'auto' решает размер экрана, иначе — выбор пользователя.
 * Результат кладётся в data-view на <html> — по нему работает вёрстка в styles.css.
 */
export function applyViewMode(
  mode: ViewMode = 'auto',
  width?: number,
  height?: number,
): 'phone' | 'tablet' {
  const size =
    typeof window === 'undefined'
      ? { w: 0, h: 0 }
      : { w: window.innerWidth, h: window.innerHeight };
  const w = width ?? size.w;
  const h = height ?? size.h;
  const view: 'phone' | 'tablet' =
    mode === 'tablet' ? 'tablet' : mode === 'phone' ? 'phone' : tabletScreen(w, h) ? 'tablet' : 'phone';
  document.documentElement.dataset.view = view;
  return view;
}

/** Оформление значков в строке состояния под тему приложения */
export function applyStatusBarTheme(theme: AppTheme) {
  setStatusBarStyle(resolveTheme(theme) === 'dark' ? Style.Dark : Style.Light);
}

/** Светлые значки — на время тёмной заставки */
export function applyStatusBarLightIcons() {
  setStatusBarStyle(Style.Dark);
}

function setStatusBarStyle(style: Style) {
  if (!Capacitor.isNativePlatform()) return;
  void StatusBar.setStyle({ style }).catch(() => undefined);
  watchSystemTheme();
}

let statusBarWatch = false;

/**
 * Системная тема может смениться на ходу, и тогда Capacitor вернёт своё
 * оформление значков — повторяем настройку под тему приложения.
 */
function watchSystemTheme() {
  if (statusBarWatch) return;
  statusBarWatch = true;
  try {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => undefined);
    });
  } catch {
    /* старые WebView без matchMedia — не критично */
  }
}
