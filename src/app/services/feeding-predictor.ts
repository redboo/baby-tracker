import { Injectable } from '@angular/core';
import {
  BabyConfig,
  DEFAULT_INITIAL_VOLUME_ML,
  DEFAULT_TOPUP_VOLUME_ML,
  FeedingRecord,
  VOLUME_STEP_LARGE_ML,
  VOLUME_STEP_SMALL_ML,
} from '../models/feeding.model';
import { circularTimeDiffMinutes, MS_PER_DAY, MS_PER_HOUR } from '../utils/time.utils';

export interface PredictionResult {
  recommendedMl: number;
  baseNormMl: number;
  presets: number[];
}

const HISTORY_LOOKBACK_DAYS = 14;
const HALF_LIFE_DAYS = 3;
const TOPUP_WINDOW_MS = MS_PER_HOUR;
const EARLY_FEED_FACTOR = 0.8;
const MAIN_FEED_RATIO = 0.65;
const MIN_VALID_VOLUME_ML = 15;
const MIN_MAIN_THRESHOLD_ML = 25;
const TIME_SIGMA_MINUTES = 120;
const PRESETS_COUNT = 5;

@Injectable({ providedIn: 'root' })
export class FeedingPredictor {
  predict(
    baby: BabyConfig,
    babyRecords: FeedingRecord[],
    targetMs: number,
    feedingIntervalHours: number,
  ): PredictionResult {
    const records = [...babyRecords]
      .filter((r) => r.volumeMl > 0)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const thresholdMl = this.getMainThreshold(baby, records, targetMs);
    const baseNormMl = this.getWeightedNorm(baby, records, thresholdMl, targetMs);
    const topUpMl = this.getPreferredTopUp(records, thresholdMl, baseNormMl, targetMs);
    const stepMl = this.getPreferredStep(records);

    const prev = records.find((r) => new Date(r.timestamp).getTime() <= targetMs);
    const recommendedMl = this.resolveVolumeForInterval(
      prev,
      targetMs,
      baseNormMl,
      topUpMl,
      thresholdMl,
      stepMl,
      feedingIntervalHours,
    );

    const presets = this.buildPresets(
      recommendedMl,
      baseNormMl,
      topUpMl,
      stepMl,
      records,
      targetMs,
    );

    return { recommendedMl, baseNormMl, presets };
  }

  private resolveVolumeForInterval(
    prev: FeedingRecord | undefined,
    targetMs: number,
    baseNormMl: number,
    topUpMl: number,
    thresholdMl: number,
    stepMl: number,
    intervalHours: number,
  ): number {
    if (!prev) return baseNormMl;

    const elapsedMs = Math.max(0, targetMs - new Date(prev.timestamp).getTime());
    if (elapsedMs < TOPUP_WINDOW_MS) return topUpMl;

    const earlyWindowMs = intervalHours * MS_PER_HOUR * EARLY_FEED_FACTOR;
    if (elapsedMs < earlyWindowMs) {
      const reduced = baseNormMl - stepMl;
      return reduced >= thresholdMl ? reduced : baseNormMl;
    }

    return baseNormMl;
  }

  private getMainThreshold(baby: BabyConfig, records: FeedingRecord[], targetMs: number): number {
    const recent = this.filterByDays(records, targetMs, HISTORY_LOOKBACK_DAYS)
      .map((r) => r.volumeMl)
      .sort((a, b) => a - b);

    const referenceMl =
      recent.length >= 3
        ? recent[Math.floor(recent.length * 0.75)]
        : this.getColdStartNorm(baby, targetMs);

    return Math.max(MIN_MAIN_THRESHOLD_ML, Math.round(referenceMl * MAIN_FEED_RATIO));
  }

  private getWeightedNorm(
    baby: BabyConfig,
    records: FeedingRecord[],
    thresholdMl: number,
    targetMs: number,
  ): number {
    const mainFeeds = this.filterByDays(records, targetMs, HISTORY_LOOKBACK_DAYS).filter(
      (r) => r.volumeMl >= thresholdMl,
    );
    const coldStart = this.getColdStartNorm(baby, targetMs);

    if (mainFeeds.length === 0) return coldStart;

    const scores = new Map<number, number>();
    if (mainFeeds.length < 3) scores.set(coldStart, 0.7);

    for (const rec of mainFeeds) {
      const recMs = new Date(rec.timestamp).getTime();
      const recency = this.decayWeight(recMs, targetMs);
      const timeOfDay = this.circularTimeWeight(recMs, targetMs);
      const weight = recency * (0.65 + 0.35 * timeOfDay);
      scores.set(rec.volumeMl, (scores.get(rec.volumeMl) || 0) + weight);
    }

    return this.topScoredKey(scores) ?? mainFeeds[0].volumeMl;
  }

  private getPreferredTopUp(
    records: FeedingRecord[],
    thresholdMl: number,
    baseNormMl: number,
    targetMs: number,
  ): number {
    const topUps = this.filterByDays(records, targetMs, HISTORY_LOOKBACK_DAYS).filter(
      (r) => r.volumeMl > 0 && r.volumeMl < thresholdMl,
    );

    if (topUps.length === 0) {
      const est = Math.round((baseNormMl * 0.45) / VOLUME_STEP_SMALL_ML) * VOLUME_STEP_SMALL_ML;
      return Math.max(MIN_VALID_VOLUME_ML, est || DEFAULT_TOPUP_VOLUME_ML);
    }

    const scores = new Map<number, number>();
    for (const r of topUps) {
      const w = this.decayWeight(new Date(r.timestamp).getTime(), targetMs);
      scores.set(r.volumeMl, (scores.get(r.volumeMl) || 0) + w);
    }

    return this.topScoredKey(scores) ?? DEFAULT_TOPUP_VOLUME_ML;
  }

  private getColdStartNorm(baby: BabyConfig, targetMs: number): number {
    if (baby.weightGrams && baby.weightGrams > 1500) {
      const perFeed = baby.weightGrams / 6.5 / 7.5;
      return Math.round(perFeed / VOLUME_STEP_SMALL_ML) * VOLUME_STEP_SMALL_ML;
    }

    if (baby.birthDate) {
      const birthMs = new Date(baby.birthDate).getTime();
      if (!Number.isNaN(birthMs) && targetMs >= birthMs) {
        const months = (targetMs - birthMs) / (30.4 * MS_PER_DAY);
        if (months < 0.5) return 60;
        if (months < 1.5) return 90;
        if (months < 3) return 120;
        if (months < 5) return 135;
        if (months < 7) return 165;
        return 180;
      }
    }

    return DEFAULT_INITIAL_VOLUME_ML;
  }

  private getPreferredStep(records: FeedingRecord[]): number {
    return records.some(
      (r) => r.volumeMl % VOLUME_STEP_LARGE_ML !== 0 && r.volumeMl % VOLUME_STEP_SMALL_ML === 0,
    )
      ? VOLUME_STEP_SMALL_ML
      : VOLUME_STEP_LARGE_ML;
  }

  private buildPresets(
    recommendedMl: number,
    baseNormMl: number,
    topUpMl: number,
    stepMl: number,
    records: FeedingRecord[],
    targetMs: number,
  ): number[] {
    const presets = new Set<number>([recommendedMl, baseNormMl, topUpMl]);
    if (baseNormMl - stepMl >= MIN_VALID_VOLUME_ML) presets.add(baseNormMl - stepMl);
    presets.add(baseNormMl + stepMl);

    const scores = new Map<number, number>();
    for (const r of records) {
      if (r.volumeMl > 0) {
        const w = this.decayWeight(new Date(r.timestamp).getTime(), targetMs);
        scores.set(r.volumeMl, (scores.get(r.volumeMl) || 0) + w);
      }
    }

    for (const [vol] of [...scores.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])) {
      if (presets.size >= PRESETS_COUNT) break;
      presets.add(vol);
    }

    const fallbacks = [
      Math.max(MIN_VALID_VOLUME_ML, Math.round(topUpMl / 2)),
      topUpMl,
      baseNormMl - stepMl * 2,
      baseNormMl - stepMl,
      baseNormMl,
      baseNormMl + stepMl,
      baseNormMl + stepMl * 2,
    ];

    for (const f of fallbacks) {
      if (presets.size >= PRESETS_COUNT) break;
      if (f >= MIN_VALID_VOLUME_ML) presets.add(f);
    }

    return [...presets].slice(0, PRESETS_COUNT).sort((a, b) => a - b);
  }

  private filterByDays(records: FeedingRecord[], targetMs: number, days: number): FeedingRecord[] {
    const maxAgeMs = days * MS_PER_DAY;
    return records.filter((r) => targetMs - new Date(r.timestamp).getTime() <= maxAgeMs);
  }

  private decayWeight(recMs: number, targetMs: number): number {
    const ageDays = Math.abs(targetMs - recMs) / MS_PER_DAY;
    return Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
  }

  private circularTimeWeight(aMs: number, bMs: number): number {
    const diff = circularTimeDiffMinutes(aMs, bMs);
    return Math.exp(-(diff * diff) / (2 * TIME_SIGMA_MINUTES * TIME_SIGMA_MINUTES));
  }

  private topScoredKey(scores: Map<number, number>): number | null {
    let bestKey: number | null = null;
    let bestScore = -1;
    for (const [k, s] of scores.entries()) {
      if (s > bestScore) {
        bestScore = s;
        bestKey = k;
      }
    }
    return bestKey;
  }
}
