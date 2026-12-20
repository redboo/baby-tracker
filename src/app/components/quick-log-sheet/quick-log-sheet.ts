import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  BabyConfig,
  DEFAULT_FEEDING_INTERVAL_HOURS,
  DEFAULT_INITIAL_VOLUME_ML,
  FamilyMember,
  FeedingRecord,
} from '../../models/feeding.model';
import { FeedingPredictor } from '../../services/feeding-predictor';
import { ThemeService } from '../../services/theme';
import { MS_PER_HOUR } from '../../utils/time.utils';
import { BottomSheet } from '../bottom-sheet/bottom-sheet';

const MIN_VOLUME_ML = 5;
const MAX_VOLUME_ML = 500;

@Component({
  selector: 'app-quick-log-sheet',
  imports: [MatIconModule, BottomSheet],
  templateUrl: './quick-log-sheet.html',
  styleUrl: './quick-log-sheet.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuickLogSheet implements OnInit {
  private readonly predictor = inject(FeedingPredictor);
  readonly theme = inject(ThemeService);

  readonly baby = input.required<BabyConfig>();
  readonly babyRecords = input<FeedingRecord[]>([]);
  readonly intervalHours = input<number>(DEFAULT_FEEDING_INTERVAL_HOURS);
  readonly members = input<FamilyMember[]>([]);
  readonly myRole = input<string>('Папа');
  readonly initialVolume = input<number>(DEFAULT_INITIAL_VOLUME_ML);
  readonly now = input<number>(Date.now());
  readonly isLoading = input.required<boolean>();

  readonly customDate = signal<Date | null>(null);
  readonly selectedVolume = signal<number>(DEFAULT_INITIAL_VOLUME_ML);
  readonly selectedFeeder = signal<string>('Вы');
  readonly isEditingManual = signal<boolean>(false);
  readonly manualDraft = signal<string>('');
  readonly hasManualVolume = signal<boolean>(false);
  readonly volumeInputRef = viewChild<ElementRef<HTMLInputElement>>('volumeInput');

  readonly effectiveColor = computed(() => this.theme.accentFor(this.baby().accentColor));

  readonly closeSheet = output<void>();
  readonly submitFeeding = output<{ baby: BabyConfig; date: Date; volumeMl: number }>();

  constructor() {
    effect(() => {
      this.volumeInputRef()?.nativeElement.focus();
    });
  }

  readonly feedingDate = computed(() => this.customDate() ?? new Date(this.now()));

  readonly feedingTimeFormatted = computed(() =>
    this.feedingDate().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
  );

  readonly smartPresets = computed<number[]>(
    () =>
      this.predictor.predict(
        this.baby(),
        this.babyRecords(),
        this.feedingDate().getTime(),
        this.intervalHours(),
      ).presets,
  );

  readonly feederRoles = computed<string[]>(() => {
    const list = this.members();
    if (list.length > 0) {
      return [...new Set(list.map((m) => (m.isCurrentUser ? 'Вы' : m.role)))];
    }
    const mine = this.myRole();
    const other = mine === 'Папа' ? 'Мама' : mine === 'Мама' ? 'Папа' : 'Родитель';
    return ['Вы', other, 'Бабушка'];
  });

  ngOnInit(): void {
    this.selectedVolume.set(this.initialVolume());
  }

  setCustomTime(hhmm: string): void {
    const [hours, minutes] = hhmm.split(':').map(Number);
    if (Number.isNaN(hours) || Number.isNaN(minutes)) return;

    const d = new Date(this.now());
    d.setHours(hours, minutes, 0, 0);
    if (d.getTime() - this.now() > MS_PER_HOUR) d.setDate(d.getDate() - 1);
    this.customDate.set(d);

    if (!this.hasManualVolume()) {
      const { recommendedMl } = this.predictor.predict(
        this.baby(),
        this.babyRecords(),
        d.getTime(),
        this.intervalHours(),
      );
      this.selectedVolume.set(recommendedMl);
    }
  }

  resetToNow(): void {
    this.customDate.set(null);
    if (!this.hasManualVolume()) {
      const { recommendedMl } = this.predictor.predict(
        this.baby(),
        this.babyRecords(),
        this.now(),
        this.intervalHours(),
      );
      this.selectedVolume.set(recommendedMl);
    }
  }

  selectPreset(vol: number): void {
    this.hasManualVolume.set(true);
    this.selectedVolume.set(vol);
  }

  adjustVolume(delta: number): void {
    const next = Math.max(
      MIN_VOLUME_ML,
      Math.min(MAX_VOLUME_ML, (Number(this.selectedVolume()) || 0) + delta),
    );
    this.hasManualVolume.set(true);
    this.selectedVolume.set(next);
  }

  startManualEdit(): void {
    this.manualDraft.set('');
    this.isEditingManual.set(true);
  }

  onManualInput(event: Event): void {
    const digitsOnly = (event.target as HTMLInputElement).value.replace(/\D+/g, '').slice(0, 3);
    (event.target as HTMLInputElement).value = digitsOnly;
    this.manualDraft.set(digitsOnly);
  }

  stepManualDraft(event: Event, delta: number): void {
    event.preventDefault();
    const base = Number(this.manualDraft()) || this.selectedVolume();
    const next = Math.max(MIN_VOLUME_ML, Math.min(MAX_VOLUME_ML, base + delta));
    this.manualDraft.set(String(next));
  }

  finishManualEdit(): void {
    if (!this.isEditingManual()) return;
    const raw = this.manualDraft().trim();
    this.isEditingManual.set(false);

    if (!raw) return;
    const parsed = Number(raw);
    if (!parsed || Number.isNaN(parsed)) return;

    const clamped = Math.max(MIN_VOLUME_ML, Math.min(MAX_VOLUME_ML, parsed));
    this.hasManualVolume.set(true);
    this.selectedVolume.set(clamped);
  }

  cancelManualEdit(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    this.isEditingManual.set(false);
  }

  onSubmit(): void {
    const volumeMl = Number(this.selectedVolume()) || 0;
    if (volumeMl <= 0) return;

    this.submitFeeding.emit({
      baby: this.baby(),
      date: this.feedingDate(),
      volumeMl,
    });
  }
}
