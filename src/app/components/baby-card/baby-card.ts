import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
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
  readonly quickLog = output<BabyDashboardItem>();

  readonly justLogged = signal<boolean>(false);

  onQuickLogClick(event: Event): void {
    event.stopPropagation();
    if (this.justLogged()) return;

    this.justLogged.set(true);
    this.quickLog.emit(this.item());
    setTimeout(() => this.justLogged.set(false), 1500);
  }
}
