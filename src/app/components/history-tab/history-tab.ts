import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { BabyConfig, FeedingRecord } from '../../models/feeding.model';

export interface HistoryDisplayRecord {
  record: FeedingRecord;
  accentColor: string;
  agoText: string;
  roleLabel: string;
}

export interface HistoryGroup {
  label: string;
  items: HistoryDisplayRecord[];
}

@Component({
  selector: 'app-history-tab',
  imports: [FormsModule, MatIconModule],
  templateUrl: './history-tab.html',
  styleUrl: './history-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryTab {
  readonly babies = input.required<BabyConfig[]>();
  readonly records = input.required<FeedingRecord[]>();
  readonly filterBabyId = input.required<string>();
  readonly currentUserEmail = input<string>('');
  readonly myRole = input<string>('Папа');
  readonly now = input<number>(Date.now());

  readonly editingRecordId = signal<string | null>(null);
  readonly editVolumeDraft = signal<number>(120);
  readonly volumeInputRef = viewChild<ElementRef<HTMLInputElement>>('volumeInput');

  readonly filterChange = output<string>();
  readonly removeRecord = output<FeedingRecord>();
  readonly updateVolume = output<{ record: FeedingRecord; volumeMl: number }>();

  constructor() {
    effect(() => {
      const el = this.volumeInputRef()?.nativeElement;
      if (el) {
        el.focus();
        el.select();
      }
    });
  }

  readonly groupedHistory = computed<HistoryGroup[]>(() => {
    const currentNow = this.now();
    const todayStr = new Date(currentNow).toLocaleDateString('ru-RU');
    const yesterdayStr = new Date(currentNow - 24 * 60 * 60 * 1000).toLocaleDateString('ru-RU');

    const babyMap = new Map<string, BabyConfig>();
    for (const b of this.babies()) {
      babyMap.set(b.id, b);
      babyMap.set(b.name, b);
    }

    const groupsMap = new Map<string, HistoryDisplayRecord[]>();

    for (const r of this.records()) {
      const recDate = new Date(r.timestamp);
      const dateStr = recDate.toLocaleDateString('ru-RU');
      const label =
        dateStr === todayStr ? 'Сегодня' : dateStr === yesterdayStr ? 'Вчера' : r.dateDisplay;

      const baby = babyMap.get(r.babyId) || babyMap.get(r.babyName);
      const accentColor = baby?.accentColor || '#5b9bff';

      const diffMs = Math.max(0, currentNow - recDate.getTime());
      const agoText = this.formatAgo(diffMs);
      const roleLabel = this.resolveRole(r.createdByEmail);

      const list = groupsMap.get(label) || [];
      list.push({ record: r, accentColor, agoText, roleLabel });
      groupsMap.set(label, list);
    }

    return [...groupsMap.entries()].map(([label, items]) => ({ label, items }));
  });

  startEdit(rec: FeedingRecord): void {
    this.editingRecordId.set(rec.id);
    this.editVolumeDraft.set(rec.volumeMl);
  }

  saveEdit(rec: FeedingRecord): void {
    if (this.editingRecordId() !== rec.id) return;
    const val = Math.max(5, Math.min(500, Number(this.editVolumeDraft()) || 0));
    this.editingRecordId.set(null);
    if (val > 0 && val !== rec.volumeMl) {
      this.updateVolume.emit({ record: rec, volumeMl: val });
    }
  }

  cancelEdit(event?: Event): void {
    event?.preventDefault();
    this.editingRecordId.set(null);
  }

  private formatAgo(diffMs: number): string {
    const totalMinutes = Math.floor(diffMs / 60_000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes}м назад`;
    return `${hours}ч ${minutes}м назад`;
  }

  private resolveRole(email?: string | null): string {
    if (!email) return '';
    const me = this.currentUserEmail().toLowerCase().trim();
    if (me && email.toLowerCase().trim() === me) return 'Вы';
    const mine = this.myRole();
    if (mine === 'Папа') return 'Мама';
    if (mine === 'Мама') return 'Папа';
    return 'Родитель';
  }
}
