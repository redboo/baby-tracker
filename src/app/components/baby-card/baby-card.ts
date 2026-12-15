import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { BabyDashboardItem } from '../../app';
import { BabyConfig } from '../../models/feeding.model';

@Component({
  selector: 'app-baby-card',
  imports: [MatIconModule],
  templateUrl: './baby-card.html',
  styleUrl: './baby-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BabyCard {
  readonly item = input.required<BabyDashboardItem>();
  readonly selectBaby = output<BabyConfig>();
}
