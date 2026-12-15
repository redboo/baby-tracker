import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { BabyConfig, FEEDING_READY_MS, FeedingRecord } from './models/feeding.model';
import { GoogleSheetsService } from './services/google-sheets.service';

export interface BabyDashboardItem {
  baby: BabyConfig;
  lastRecord: FeedingRecord | null;
  elapsedText: string;
  isReadyToFeed: boolean;
  total24hMl: number;
}

@Component({
  selector: 'app-root',
  imports: [FormsModule, MatButtonModule, MatIconModule, MatSnackBarModule],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit, OnDestroy {
  readonly sheets = inject(GoogleSheetsService);
  private readonly snackBar = inject(MatSnackBar);

  private timerId: any;
  private syncTimerId: any;
  private readonly onVisibilityChange = (): void => {
    if (!document.hidden && this.sheets.isAuthenticated()) {
      this.now.set(Date.now());
      this.sheets.loadRecords();
      this.sheets.loadBabies();
    }
  };

  // Текущее время для живого пересчёта таймеров каждую минуту
  readonly now = signal<number>(Date.now());

  // Тема оформления (по умолчанию безопасная тёмная)
  readonly isLightTheme = signal<boolean>(localStorage.getItem('bt_theme') === 'light');

  // Активная вкладка ('dashboard' | 'history' | 'settings')
  readonly activeTab = signal<'dashboard' | 'history' | 'settings'>('dashboard');

  // Настройка имён детей (для онбординга и редактирования)
  readonly draftNames = signal<string[]>(['', '', '']);
  readonly partnerEmail = signal<string>('');

  // Нижняя панель быстрого ввода кормления
  readonly selectedBaby = signal<BabyConfig | null>(null);
  readonly recordToDelete = signal<FeedingRecord | null>(null);
  readonly timeOffsetMinutes = signal<number>(0);
  readonly selectedVolume = signal<number>(120);
  readonly volumePresets = Array.from({ length: 5 }, (_, i) => 60 + i * 30);

  // Фильтр в истории
  readonly historyFilterBabyId = signal<string>('all');

  readonly feedingDate = computed(() => new Date(this.now() + this.timeOffsetMinutes() * 60_000));

  readonly feedingTimeFormatted = computed(() =>
    this.feedingDate().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
  );

  // Данные для карточек на главном экране
  readonly dashboardItems = computed<BabyDashboardItem[]>(() => {
    const currentNow = this.now();
    const allRecords = this.sheets.records();
    const cutoff24h = currentNow - 24 * 60 * 60 * 1000;

    return this.sheets.babies().map((baby) => {
      const babyRecords = allRecords.filter(
        (r) => r.babyId === baby.id || r.babyName === baby.name,
      );
      const lastRecord = babyRecords[0] || null;

      let elapsedText = 'Ещё не кормили';
      let isReadyToFeed = true;

      if (lastRecord) {
        const diffMs = Math.max(0, currentNow - new Date(lastRecord.timestamp).getTime());
        isReadyToFeed = diffMs >= FEEDING_READY_MS;
        elapsedText = this.formatElapsed(diffMs);
      }

      const total24hMl = babyRecords
        .filter((r) => new Date(r.timestamp).getTime() >= cutoff24h)
        .reduce((sum, r) => sum + r.volumeMl, 0);

      return { baby, lastRecord, elapsedText, isReadyToFeed, total24hMl };
    });
  });

  // Отфильтрованная история за последние 24 часа
  readonly records24h = computed(() => {
    const cutoff24h = this.now() - 24 * 60 * 60 * 1000;
    const filterId = this.historyFilterBabyId();

    return this.sheets.records().filter((r) => {
      const isRecent = new Date(r.timestamp).getTime() >= cutoff24h;
      const matchesBaby = filterId === 'all' || r.babyId === filterId;
      return isRecent && matchesBaby;
    });
  });

  ngOnInit(): void {
    this.applyThemeClass();
    this.timerId = setInterval(() => this.now.set(Date.now()), 30_000);

    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.syncTimerId = setInterval(() => {
      if (!document.hidden && this.sheets.isAuthenticated() && !this.sheets.isLoading()) {
        this.sheets.loadRecords();
      }
    }, 15_000);
  }

  ngOnDestroy(): void {
    if (this.timerId) clearInterval(this.timerId);
    if (this.syncTimerId) clearInterval(this.syncTimerId);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  toggleTheme(): void {
    const next = !this.isLightTheme();
    this.isLightTheme.set(next);
    localStorage.setItem('bt_theme', next ? 'light' : 'dark');
    this.applyThemeClass();
  }

  private applyThemeClass(): void {
    const isLight = this.isLightTheme();
    document.documentElement.classList.toggle('light-theme', isLight);
    document
      .getElementById('theme-color-meta')
      ?.setAttribute('content', isLight ? '#f4f6fa' : '#0d0f14');
  }

  private formatElapsed(diffMs: number): string {
    const totalMinutes = Math.floor(diffMs / 60_000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes} мин назад`;
    return `${hours}ч ${minutes}м назад`;
  }

  // Управление полями имён детей
  updateDraftName(index: number, value: string): void {
    this.draftNames.update((list) => {
      const copy = [...list];
      copy[index] = value;
      return copy;
    });
  }

  addDraftChildField(): void {
    if (this.draftNames().length < 5) {
      this.draftNames.update((list) => [...list, '']);
    }
  }

  removeDraftChildField(index: number): void {
    if (this.draftNames().length > 1) {
      this.draftNames.update((list) => list.filter((_, i) => i !== index));
    }
  }

  openSettings(): void {
    const current = this.sheets.babies().map((b) => b.name);
    this.draftNames.set(current.length > 0 ? current : ['', '', '']);
    this.activeTab.set('settings');
  }

  async saveBabiesSetup(): Promise<void> {
    await this.sheets.saveBabies(this.draftNames());
    this.activeTab.set('dashboard');
    this.notify('Состав семьи сохранён');
  }

  async invitePartner(): Promise<void> {
    const email = this.partnerEmail().trim();
    if (!email) return;
    try {
      await this.sheets.shareWithParent(email);
      this.partnerEmail.set('');
      this.notify(`Доступ открыт для ${email}`);
    } catch {
      this.notify('Не удалось открыть доступ. Проверьте Gmail');
    }
  }

  // Быстрая запись кормления
  openQuickLog(baby: BabyConfig): void {
    this.selectedBaby.set(baby);
    this.timeOffsetMinutes.set(0);
    const lastForBaby = this.sheets.records().find((r) => r.babyId === baby.id);
    if (lastForBaby?.volumeMl) {
      this.selectedVolume.set(lastForBaby.volumeMl);
    }
  }

  closeQuickLog(): void {
    this.selectedBaby.set(null);
  }

  shiftTime(minutes: number): void {
    this.timeOffsetMinutes.update((v) => v + minutes);
  }

  async submitFeeding(): Promise<void> {
    const baby = this.selectedBaby();
    if (!baby) return;
    const vol = Number(this.selectedVolume()) || 0;
    if (vol <= 0) return;

    await this.sheets.addFeeding(baby, this.feedingDate(), vol);
    this.closeQuickLog();
    this.notify(`${baby.name}: записано ${vol} мл`);
  }

  askRemoveRecord(record: FeedingRecord): void {
    this.recordToDelete.set(record);
  }

  cancelRemoveRecord(): void {
    this.recordToDelete.set(null);
  }

  async confirmRemoveRecord(): Promise<void> {
    const record = this.recordToDelete();
    if (!record) return;

    this.recordToDelete.set(null);
    await this.sheets.deleteRecord(record.rowIndex);
    this.notify('Запись удалена');
  }

  private notify(message: string): void {
    this.snackBar.open(message, 'ОК', { duration: 2500 });
  }
}
