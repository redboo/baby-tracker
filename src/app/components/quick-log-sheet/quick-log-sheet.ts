import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { BabyConfig } from '../../models/feeding.model';

@Component({
  selector: 'app-quick-log-sheet',
  imports: [FormsModule, MatButtonModule, MatIconModule],
  templateUrl: './quick-log-sheet.html',
  styleUrl: './quick-log-sheet.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuickLogSheet {
  readonly baby = input.required<BabyConfig>();
  readonly feedingTimeFormatted = input.required<string>();
  readonly timeOffsetMinutes = input.required<number>();
  readonly selectedVolume = input.required<number>();
  readonly volumePresets = input.required<number[]>();
  readonly isLoading = input.required<boolean>();

  readonly closeSheet = output<void>();
  readonly shiftTime = output<number>();
  readonly resetTime = output<void>();
  readonly volumeChange = output<number>();
  readonly submitFeeding = output<void>();
}
