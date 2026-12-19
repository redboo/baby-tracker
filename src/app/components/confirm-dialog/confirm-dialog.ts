import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

export interface ConfirmDialogData {
  title: string;
  message: string;
  confirmText?: string;
  onConfirm: () => Promise<void> | void;
}

@Component({
  selector: 'app-confirm-dialog',
  templateUrl: './confirm-dialog.html',
  styleUrl: './confirm-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialog {
  readonly data = input.required<ConfirmDialogData>();

  readonly confirm = output<void>();
  readonly cancel = output<void>();
}
