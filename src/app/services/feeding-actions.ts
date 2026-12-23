import { inject, Injectable, signal } from '@angular/core';
import { ConfirmDialogData } from '../components/confirm-dialog/confirm-dialog';
import { BabyConfig, DEFAULT_BABY_COLOR, DraftBaby, FeedingRecord } from '../models/feeding.model';
import { FirestoreStore } from './firestore';
import { ToastStore } from './toast';

const ROLE_KEY = 'baby_tracker_role';

@Injectable({ providedIn: 'root' })
export class FeedingActionsService {
  private readonly sheets = inject(FirestoreStore);
  private readonly toast = inject(ToastStore);

  readonly myRole = signal(localStorage.getItem(ROLE_KEY) || 'Папа');
  readonly confirmDialog = signal<ConfirmDialogData | null>(null);

  async runConfirm(): Promise<void> {
    const current = this.confirmDialog();
    this.confirmDialog.set(null);
    await current?.onConfirm();
  }

  async saveBabies(list: DraftBaby[], silent = false): Promise<void> {
    await this.sheets.saveBabies(list);
    if (!silent) {
      this.toast.show('Сохранено ✓');
    }
  }

  async saveInterval(hours: number): Promise<void> {
    try {
      await this.sheets.saveFeedingInterval(hours);
      this.toast.show(`Интервал: ${String(hours).replace('.', ',')} ч`);
    } catch {
      this.toast.showDanger('Не удалось сохранить интервал');
    }
  }

  async saveMember(event: { email: string; role: string; isNew: boolean }): Promise<void> {
    try {
      await this.sheets.saveMemberRole(event.email, event.role);
      const myEmail = (this.sheets.currentUser()?.email || '').toLowerCase().trim();
      if (event.email === myEmail) {
        this.myRole.set(event.role);
        localStorage.setItem(ROLE_KEY, event.role);
      }
      this.toast.show(event.isNew ? 'Приглашение отправлено ✓' : 'Роль сохранена ✓');
    } catch {
      this.toast.showDanger('Не удалось сохранить участника');
    }
  }

  askDeleteBaby(event: {
    baby: DraftBaby;
    index: number;
    currentList: DraftBaby[];
    onUpdated: (next: DraftBaby[]) => void;
    onDeleted: () => void;
  }): void {
    this.confirmDialog.set({
      title: 'Удалить малыша?',
      message: `Карточка <strong>${event.baby.name}</strong> скроется с экрана, но история кормлений останется в базе.`,
      confirmText: 'Удалить',
      onConfirm: async () => {
        const prevList = [...event.currentList];
        const nextList = prevList.filter((_, i) => i !== event.index);
        event.onDeleted();
        event.onUpdated(nextList);
        await this.saveBabies(nextList, true);
        this.toast.show(`Удалено: ${event.baby.name}`, {
          accentColor: event.baby.accentColor,
          actionLabel: 'Вернуть',
          onUndo: async () => {
            event.onUpdated(prevList);
            await this.saveBabies(prevList, true);
            this.toast.show('Малыш возвращён ✓', { accentColor: event.baby.accentColor });
          },
        });
      },
    });
  }

  askRemoveMember(event: { email: string; role: string; onDeleted: () => void }): void {
    this.confirmDialog.set({
      title: 'Убрать из семьи?',
      message: `<strong>${event.role}</strong> (${event.email}) потеряет доступ к общей базе кормлений.`,
      confirmText: 'Убрать',
      onConfirm: async () => {
        try {
          await this.sheets.removeMember(event.email);
          event.onDeleted();
          this.toast.showDanger('Доступ закрыт');
        } catch {
          this.toast.showDanger('Не удалось убрать участника');
        }
      },
    });
  }

  askRemoveRecord(record: FeedingRecord): void {
    this.confirmDialog.set({
      title: 'Удалить запись?',
      message: `<strong>${record.babyName}</strong> — ${record.volumeMl} мл в ${record.timeDisplay}`,
      confirmText: 'Удалить',
      onConfirm: async () => {
        const babyColor = this.babyColorFor(record.babyId, record.babyName);
        await this.sheets.deleteRecord(record.id);
        this.toast.show(`${record.babyName} · ${record.volumeMl} мл удалено`, {
          accentColor: babyColor,
          actionLabel: 'Вернуть',
          onUndo: async () => {
            const baby = this.sheets
              .babies()
              .find((b) => b.id === record.babyId || b.name === record.babyName) || {
              id: record.babyId,
              name: record.babyName,
              accentColor: DEFAULT_BABY_COLOR.accentColor,
              bgTint: DEFAULT_BABY_COLOR.bgTint,
            };
            await this.sheets.addFeeding(baby, new Date(record.timestamp), record.volumeMl);
            this.toast.show('Запись возвращена ✓', { accentColor: babyColor });
          },
        });
      },
    });
  }

  async logFeeding(baby: BabyConfig, date: Date, volumeMl: number): Promise<void> {
    await this.sheets.addFeeding(baby, date, volumeMl);

    const created = this.sheets
      .records()
      .find((r) => r.babyId === baby.id && r.volumeMl === volumeMl);

    this.toast.show(`${baby.name} · +${volumeMl} мл ✓`, {
      accentColor: baby.accentColor,
      actionLabel: 'Отменить',
      onUndo: created
        ? async () => {
            await this.sheets.deleteRecord(created.id);
            this.toast.show('Кормление отменено', { accentColor: baby.accentColor });
          }
        : undefined,
    });
  }

  async updateVolume(record: FeedingRecord, volumeMl: number): Promise<void> {
    const prev = record.volumeMl;
    const babyColor = this.babyColorFor(record.babyId, record.babyName);
    await this.sheets.updateRecordVolume(record.id, volumeMl);
    this.toast.show(`Объём: ${prev} → ${volumeMl} мл`, {
      accentColor: babyColor,
      actionLabel: 'Вернуть',
      onUndo: async () => {
        await this.sheets.updateRecordVolume(record.id, prev);
        this.toast.show(`Возвращено ${prev} мл ✓`, { accentColor: babyColor });
      },
    });
  }

  formatAuthorRole(createdByEmail?: string | null): string {
    if (!createdByEmail) return '';
    const clean = createdByEmail.toLowerCase().trim();
    const myEmail = (this.sheets.currentUser()?.email || '').toLowerCase().trim();
    if (clean === myEmail) return 'Вы';

    const member = this.sheets.members().find((m) => m.email === clean);
    if (member) return member.role;

    const mine = this.myRole();
    return mine === 'Папа' ? 'Мама' : mine === 'Мама' ? 'Папа' : 'Близкий';
  }

  private babyColorFor(babyId: string, babyName?: string): string {
    const found = this.sheets.babies().find((b) => b.id === babyId || b.name === babyName);
    return found?.accentColor || '#8E8E93';
  }
}
