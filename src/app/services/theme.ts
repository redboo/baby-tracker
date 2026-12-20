import { computed, Injectable, signal } from '@angular/core';
import { BABY_PALETTE } from '../models/feeding.model';

export type ThemeMode = 'dark' | 'night' | 'light';

const THEME_KEY = 'baby_tracker_theme';

const THEME_META: Record<ThemeMode, string> = {
  dark: '#0B0D12',
  night: '#000000',
  light: '#F2F3F7',
};

const NIGHT_PALETTE = ['#ff3b2f', '#ffa51f', '#ff5c8a', '#ff7a1a', '#e8c547'] as const;

const NIGHT_BY_ACCENT = new Map<string, string>(
  BABY_PALETTE.map((item, idx) => [
    item.accentColor.toLowerCase(),
    NIGHT_PALETTE[idx % NIGHT_PALETTE.length],
  ]),
);

const THEME_ORDER: readonly ThemeMode[] = ['dark', 'night', 'light'];

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<ThemeMode>((localStorage.getItem(THEME_KEY) as ThemeMode) || 'dark');
  readonly isNight = computed(() => this.mode() === 'night');

  constructor() {
    this.apply(this.mode());
  }

  accentFor(color: string): string {
    if (!this.isNight()) return color;
    return NIGHT_BY_ACCENT.get(color.toLowerCase()) ?? NIGHT_PALETTE[0];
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
