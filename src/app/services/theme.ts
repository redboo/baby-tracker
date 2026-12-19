import { Injectable, signal } from '@angular/core';

export type ThemeMode = 'dark' | 'night' | 'light';

const THEME_KEY = 'baby_tracker_theme';

const THEME_META: Record<ThemeMode, string> = {
  dark: '#0B0D12',
  night: '#000000',
  light: '#F2F3F7',
};

const THEME_ORDER: readonly ThemeMode[] = ['dark', 'night', 'light'];

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<ThemeMode>((localStorage.getItem(THEME_KEY) as ThemeMode) || 'dark');

  constructor() {
    this.apply(this.mode());
  }

  cycle(): void {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(this.mode()) + 1) % THEME_ORDER.length];
    this.mode.set(next);
    localStorage.setItem(THEME_KEY, next);
    this.apply(next);
  }

  private apply(mode: ThemeMode): void {
    document.documentElement.dataset['theme'] = mode;
    document.getElementById('theme-color-meta')?.setAttribute('content', THEME_META[mode]);
  }
}
