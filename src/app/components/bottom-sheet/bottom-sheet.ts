import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  OnDestroy,
  OnInit,
  output,
  signal,
} from '@angular/core';

const SWIPE_CLOSE_PX = 85;
const QUICK_FLICK_PX = 36;
const QUICK_FLICK_VELOCITY = 0.45;

@Component({
  selector: 'app-bottom-sheet',
  templateUrl: './bottom-sheet.html',
  styleUrl: './bottom-sheet.scss',
  host: {
    '(document:keydown.escape)': 'onEscape($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BottomSheet implements OnInit, OnDestroy {
  private readonly hostEl = inject(ElementRef<HTMLElement>).nativeElement;

  readonly accentColor = input<string | null>(null);
  readonly ariaLabel = input<string>('Панель');

  readonly closeSheet = output<void>();

  private startY = 0;
  private startTime = 0;
  private tracking = false;

  readonly dragY = signal(0);
  readonly isDragging = signal(false);

  ngOnInit(): void {
    document.body.appendChild(this.hostEl);
  }

  ngOnDestroy(): void {
    this.hostEl.remove();
  }

  onEscape(event: Event): void {
    if (event.defaultPrevented) return;
    this.closeSheet.emit();
  }

  onTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 1) return;
    if (!this.canStartDrag(event.target as HTMLElement, event.currentTarget as HTMLElement)) return;

    this.startY = event.touches[0].clientY;
    this.startTime = Date.now();
    this.tracking = true;
    this.isDragging.set(true);
  }

  onTouchMove(event: TouchEvent): void {
    if (!this.tracking || event.touches.length !== 1) return;
    const dy = event.touches[0].clientY - this.startY;

    if (dy > 0) {
      this.dragY.set(dy);
      if (event.cancelable) event.preventDefault();
    } else {
      this.dragY.set(0);
    }
  }

  onTouchEnd(): void {
    if (!this.tracking) return;
    this.finishDrag();
  }

  onMouseDown(event: MouseEvent): void {
    if (event.button !== 0) return;
    if (!this.canStartDrag(event.target as HTMLElement, event.currentTarget as HTMLElement)) return;

    this.startY = event.clientY;
    this.startTime = Date.now();
    this.tracking = true;
    this.isDragging.set(true);

    const onMove = (e: MouseEvent) => {
      if (!this.tracking) return;
      this.dragY.set(Math.max(0, e.clientY - this.startY));
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (this.tracking) this.finishDrag();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  private canStartDrag(target: HTMLElement, container: HTMLElement): boolean {
    if (target.closest('button, input, select, textarea, a')) return false;
    const body = container.querySelector('.sheet-body');
    return !body || body.scrollTop <= 0;
  }

  private finishDrag(): void {
    const offset = this.dragY();
    const elapsed = Math.max(1, Date.now() - this.startTime);
    const velocity = offset / elapsed;

    this.tracking = false;
    this.isDragging.set(false);
    this.dragY.set(0);

    if (offset > SWIPE_CLOSE_PX || (offset > QUICK_FLICK_PX && velocity > QUICK_FLICK_VELOCITY)) {
      this.closeSheet.emit();
    }
  }
}
