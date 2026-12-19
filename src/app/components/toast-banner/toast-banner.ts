import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ToastStore } from '../../services/toast';

const SWIPE_DISMISS_PX = 24;

@Component({
  selector: 'app-toast-banner',
  templateUrl: './toast-banner.html',
  styleUrl: './toast-banner.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToastBanner {
  readonly store = inject(ToastStore);

  private startX = 0;
  private startY = 0;
  private dragging = false;

  readonly dragOffset = signal<{ x: number; y: number }>({ x: 0, y: 0 });
  readonly isDragging = signal(false);

  onPointerDown(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button')) return;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.dragging = true;
    this.isDragging.set(true);
    this.store.pause();
  }

  onPointerMove(event: PointerEvent): void {
    if (!this.dragging) return;
    this.dragOffset.set({
      x: event.clientX - this.startX,
      y: event.clientY - this.startY,
    });
  }

  onPointerUp(): void {
    if (!this.dragging) return;
    const { x, y } = this.dragOffset();
    this.dragging = false;
    this.isDragging.set(false);
    this.dragOffset.set({ x: 0, y: 0 });

    if (Math.hypot(x, y) > SWIPE_DISMISS_PX) {
      this.store.dismiss();
    } else {
      this.store.resume();
    }
  }
}
