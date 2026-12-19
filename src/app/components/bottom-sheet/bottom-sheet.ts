import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';

const SWIPE_CLOSE_PX = 64;

@Component({
  selector: 'app-bottom-sheet',
  templateUrl: './bottom-sheet.html',
  styleUrl: './bottom-sheet.scss',
  host: {
    '(document:keydown.escape)': 'closeSheet.emit()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BottomSheet {
  readonly accentColor = input<string | null>(null);
  readonly ariaLabel = input<string>('Панель');

  readonly closeSheet = output<void>();

  private startY = 0;
  private dragging = false;

  readonly dragY = signal(0);
  readonly isDragging = signal(false);

  onHandleDown(event: PointerEvent): void {
    (event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId);
    this.startY = event.clientY;
    this.dragging = true;
    this.isDragging.set(true);
  }

  onHandleMove(event: PointerEvent): void {
    if (!this.dragging) return;
    this.dragY.set(Math.max(0, event.clientY - this.startY));
  }

  onHandleUp(): void {
    if (!this.dragging) return;
    const offset = this.dragY();
    this.dragging = false;
    this.isDragging.set(false);
    this.dragY.set(0);

    if (offset > SWIPE_CLOSE_PX) {
      this.closeSheet.emit();
    }
  }
}
