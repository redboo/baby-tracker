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

  readonly closeSheet = output<void>();
  readonly timeChange = output<string>();
  readonly resetTime = output<void>();
  readonly volumeChange = output<number>();
  readonly feederChange = output<string>();
  readonly submitFeeding = output<void>();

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
