import { Injectable, signal } from '@angular/core';

export interface ToastOptions {
  readonly accentColor?: string;
  readonly actionLabel?: string;
  readonly onUndo?: () => Promise<void> | void;
}

export interface ToastItem {
  readonly id: number;
  readonly message: string;
  readonly durationMs: number;
  readonly accentColor: string;
  readonly actionLabel: string;
  readonly onUndo?: () => Promise<void> | void;
}

export const TOAST_ACCENT_SUCCESS = '#10B981';
export const TOAST_ACCENT_DANGER = '#FF5A6E';

const SHORT_DURATION_MS = 2_800;
const UNDO_DURATION_MS = 5_000;

@Injectable({ providedIn: 'root' })
export class ToastStore {
  private nextId = 1;
  private timerId?: ReturnType<typeof setTimeout>;
  private startedAt = 0;
  private remainingMs = 0;

  readonly current = signal<ToastItem | null>(null);
  readonly isPaused = signal(false);

  show(message: string, options?: ToastOptions): void {
    clearTimeout(this.timerId);
    const hasUndo = !!options?.onUndo;
    const durationMs = hasUndo ? UNDO_DURATION_MS : SHORT_DURATION_MS;

    this.remainingMs = durationMs;
    this.isPaused.set(false);
    this.current.set({
      id: this.nextId++,
      message,
      durationMs,
      accentColor: options?.accentColor || TOAST_ACCENT_SUCCESS,
      actionLabel: options?.actionLabel || 'Вернуть',
      onUndo: options?.onUndo,
    });
    this.startTimer();
  }

  showDanger(message: string, options?: Omit<ToastOptions, 'accentColor'>): void {
    this.show(message, { ...options, accentColor: TOAST_ACCENT_DANGER });
  }

  pause(): void {
    if (!this.current() || this.isPaused()) return;
    clearTimeout(this.timerId);
    this.remainingMs = Math.max(0, this.remainingMs - (Date.now() - this.startedAt));
    this.isPaused.set(true);
  }

  resume(): void {
    if (!this.current() || !this.isPaused()) return;
    this.isPaused.set(false);
    this.startTimer();
  }

  dismiss(): void {
    clearTimeout(this.timerId);
    this.isPaused.set(false);
    this.current.set(null);
  }

  async triggerUndo(): Promise<void> {
    const item = this.current();
    this.dismiss();
    await item?.onUndo?.();
  }

  private startTimer(): void {
    this.startedAt = Date.now();
    this.timerId = setTimeout(() => this.dismiss(), this.remainingMs);
  }
}
