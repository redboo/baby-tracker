export const MS_PER_MINUTE = 60_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;

export function formatDuration(diffMs: number): string {
  const totalMinutes = Math.floor(diffMs / MS_PER_MINUTE);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours === 0 ? `${minutes}м` : `${hours}ч ${minutes}м`;
}

export function circularTimeDiffMinutes(aMs: number, bMs: number): number {
  const aMin = new Date(aMs).getHours() * 60 + new Date(aMs).getMinutes();
  const bMin = new Date(bMs).getHours() * 60 + new Date(bMs).getMinutes();
  const diff = Math.abs(aMin - bMin);
  return Math.min(diff, 1440 - diff);
}
