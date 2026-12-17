import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import pkg from '../../../../package.json';
import { DraftBaby, FamilyMember } from '../../models/feeding.model';

export const ROLES = [
  'Мама',
  'Папа',
  'Бабушка',
  'Дедушка',
  'Брат',
  'Сестра',
  'Сват',
  'Сватья',
  'Тётя',
  'Дядя',
  'Няня',
];

@Component({
  selector: 'app-settings-tab',
  imports: [FormsModule, MatIconModule, DragDropModule],
  templateUrl: './settings-tab.html',
  styleUrl: './settings-tab.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsTab {
  readonly draftBabies = input.required<DraftBaby[]>();
  readonly members = input<FamilyMember[]>([]);
  readonly isLoading = input.required<boolean>();
  readonly needsOnboarding = input<boolean>(false);

  readonly appVersion = pkg.version;
  readonly roles = ROLES;

  readonly sheetOpen = signal<boolean>(false);
  readonly isNewMember = signal<boolean>(false);
  readonly isOwnerMember = signal<boolean>(false);
  readonly sheetEmail = signal<string>('');
  readonly sheetRole = signal<string>('');
  readonly customRole = signal<string>('');

  readonly nameChange = output<{ index: number; value: string }>();
  readonly reorderBabies = output<DraftBaby[]>();
  readonly addChild = output<void>();
  readonly removeChild = output<number>();
  readonly saveBabies = output<void>();
  readonly saveMember = output<{ email: string; role: string; isNew: boolean }>();
  readonly removeMember = output<string>();
  readonly logout = output<void>();

  readonly colorChange = output<number>();

  onDropBaby(event: CdkDragDrop<DraftBaby[]>): void {
    const list = [...this.draftBabies()];
    moveItemInArray(list, event.previousIndex, event.currentIndex);
    this.reorderBabies.emit(list);
  }

  openEditMember(member: FamilyMember): void {
    this.isNewMember.set(false);
    this.isOwnerMember.set(member.isCurrentUser);
    this.sheetEmail.set(member.email);
    if (this.roles.includes(member.role)) {
      this.sheetRole.set(member.role);
      this.customRole.set('');
    } else {
      this.sheetRole.set('');
      this.customRole.set(member.role);
    }
    this.sheetOpen.set(true);
  }

  openAddMember(): void {
    this.isNewMember.set(true);
    this.isOwnerMember.set(false);
    this.sheetEmail.set('');
    this.sheetRole.set('');
    this.customRole.set('');
    this.sheetOpen.set(true);
  }

  closeSheet(): void {
    this.sheetOpen.set(false);
  }

  selectRole(role: string): void {
    this.sheetRole.set(role);
    this.customRole.set('');
  }

  onCustomRoleInput(value: string): void {
    this.customRole.set(value);
    this.sheetRole.set('');
  }

  submitMember(): void {
    const email = this.sheetEmail().trim().toLowerCase();
    const role = (this.customRole().trim() || this.sheetRole()).trim();
    if (!email || !role) return;

    this.saveMember.emit({ email, role, isNew: this.isNewMember() });
    this.closeSheet();
  }

  deleteMember(): void {
    const email = this.sheetEmail().trim().toLowerCase();
    if (!email || this.isOwnerMember()) return;
    this.removeMember.emit(email);
    this.closeSheet();
  }

  initialOf(text: string): string {
    return (text.trim()[0] || '?').toUpperCase();
  }
}
