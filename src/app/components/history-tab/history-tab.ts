import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { BabyDashboardItem } from '../../app';
import { BabyConfig, FeedingRecord } from '../../models/feeding.model';

@Component({
  selector: 'app-history-tab',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './history-tab.html',
  styleUrl: './history-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryTab {
  readonly dashboardItems = input.required<BabyDashboardItem[]>();
  readonly babies = input.required<BabyConfig[]>();
  readonly records = input.required<FeedingRecord[]>();
  readonly filterBabyId = input.required<string>();

  readonly filterChange = output<string>();
  readonly removeRecord = output<FeedingRecord>();
}
