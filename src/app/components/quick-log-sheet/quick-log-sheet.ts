import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { BabyConfig } from '../../models/feeding.model';

@Component({
  selector: 'app-quick-log-sheet',
  imports: [FormsModule, MatIconModule],
  templateUrl: './quick-log-sheet.html',
  styleUrl: './quick-log-sheet.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuickLogSheet {
  readonly baby = input.required<BabyConfig>();
  readonly feedingTimeFormatted = input.required<string>();
  readonly isCustomTime = input<boolean>(false);
  readonly selectedVolume = input.required<number>();
  readonly smartPresets = input.required<number[]>();
  readonly feederRoles = input.required<string[]>();
  readonly selectedFeeder = input.required<string>();
  readonly isLoading = input.required<boolean>();

  readonly isEditingManual = signal<boolean>(false);
  readonly dragOffsetY = signal<number>(0);
  readonly isDragging = signal<boolean>(false);

  private startY = 0;
  private startTime = 0;

  readonly closeSheet = output<void>();
  readonly timeChange = output<string>();
  readonly resetTime = output<void>();
  readonly volumeChange = output<number>();
  readonly feederChange = output<string>();
  readonly submitFeeding = output<void>();

  onTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) return;
    this.startY = event.touches[0].clientY;
    this.startTime = Date.now();
    this.isDragging.set(true);
  }

  onTouchMove(event: TouchEvent): void {
    if (!this.isDragging()) return;
    const deltaY = event.touches[0].clientY - this.startY;
    if (deltaY > 0) {
      this.dragOffsetY.set(deltaY);
      if (event.cancelable) event.preventDefault();
    } else {
      this.dragOffsetY.set(0);
    }
  }

  onTouchEnd(): void {
    if (!this.isDragging()) return;
    this.isDragging.set(false);

    const offset = this.dragOffsetY();
    const elapsed = Math.max(1, Date.now() - this.startTime);
    const velocity = offset / elapsed;

    if (offset > 95 || (offset > 35 && velocity > 0.45)) {
      this.dragOffsetY.set(0);
      this.closeSheet.emit();
    } else {
      this.dragOffsetY.set(0);
    }
  }

  adjustVolume(delta: number): void {
    const next = Math.max(5, Math.min(500, (Number(this.selectedVolume()) || 0) + delta));
    this.volumeChange.emit(next);
  }

  startManualEdit(): void {
    this.isEditingManual.set(true);
  }

  finishManualEdit(rawValue: string | number): void {
    const parsed = Math.max(5, Math.min(500, Number(rawValue) || 60));
    this.volumeChange.emit(parsed);
    this.isEditingManual.set(false);
  }
}
