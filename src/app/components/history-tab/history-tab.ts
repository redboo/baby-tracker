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
import { MatIconModule } from '@angular/material/icon';
import { BabyConfig, FeedingRecord } from '../../models/feeding.model';
import { MS_PER_DAY, MS_PER_MINUTE } from '../../utils/time.utils';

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

const ARCHIVED_BABY_COLOR = 'var(--muted)';
const MIN_VOLUME_ML = 5;
const MAX_VOLUME_ML = 500;

@Component({
  selector: 'app-history-tab',
  imports: [MatIconModule],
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
  readonly editVolumeDraft = signal<string>('');
  readonly volumeInputRef = viewChild<ElementRef<HTMLInputElement>>('volumeInput');

  readonly filterChange = output<string>();
  readonly removeRecord = output<FeedingRecord>();
  readonly updateVolume = output<{ record: FeedingRecord; volumeMl: number }>();

  constructor() {
    effect(() => {
      this.volumeInputRef()?.nativeElement.focus();
    });
  }

  readonly groupedHistory = computed<HistoryGroup[]>(() => {
    const currentNow = this.now();
    const todayStr = new Date(currentNow).toLocaleDateString('ru-RU');
    const yesterdayStr = new Date(currentNow - MS_PER_DAY).toLocaleDateString('ru-RU');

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
      const accentColor = baby?.accentColor || ARCHIVED_BABY_COLOR;

      const agoText = this.formatAgo(Math.max(0, currentNow - recDate.getTime()));
      const roleLabel = this.resolveRole(r.createdByEmail);

      const list = groupsMap.get(label) || [];
      list.push({ record: r, accentColor, agoText, roleLabel });
      groupsMap.set(label, list);
    }

    return [...groupsMap.entries()].map(([label, items]) => ({ label, items }));
  });

  startEdit(rec: FeedingRecord): void {
    this.editingRecordId.set(rec.id);
    this.editVolumeDraft.set('');
  }

  onDraftInput(event: Event): void {
    const digitsOnly = (event.target as HTMLInputElement).value.replace(/\D+/g, '').slice(0, 3);
    (event.target as HTMLInputElement).value = digitsOnly;
    this.editVolumeDraft.set(digitsOnly);
  }

  stepDraft(event: Event, rec: FeedingRecord, delta: number): void {
    event.preventDefault();
    const base = Number(this.editVolumeDraft()) || rec.volumeMl;
    const next = Math.max(MIN_VOLUME_ML, Math.min(MAX_VOLUME_ML, base + delta));
    this.editVolumeDraft.set(String(next));
  }

  saveEdit(rec: FeedingRecord): void {
    if (this.editingRecordId() !== rec.id) return;
    const raw = this.editVolumeDraft().trim();
    this.editingRecordId.set(null);

    if (!raw) return;
    const parsed = Number(raw);
    if (!parsed || Number.isNaN(parsed)) return;

    const val = Math.max(MIN_VOLUME_ML, Math.min(MAX_VOLUME_ML, parsed));
    if (val !== rec.volumeMl) {
      this.updateVolume.emit({ record: rec, volumeMl: val });
    }
  }

  cancelEdit(event?: Event): void {
    event?.preventDefault();
    this.editingRecordId.set(null);
  }

  private formatAgo(diffMs: number): string {
    const totalMinutes = Math.floor(diffMs / MS_PER_MINUTE);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours === 0 ? `${minutes}м назад` : `${hours}ч ${minutes}м назад`;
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
