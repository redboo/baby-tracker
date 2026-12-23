import { computed, Injectable, signal } from '@angular/core';
import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  limit,
  onSnapshot,
  orderBy,
  persistentLocalCache,
  persistentMultipleTabManager,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { environment } from '../../environments/environment';
import {
  BABY_PALETTE,
  BabyConfig,
  DEFAULT_FEEDING_INTERVAL_HOURS,
  DraftBaby,
  FamilyMember,
  FeedingRecord,
} from '../models/feeding.model';

const MAX_BABIES = 5;
const RECORDS_LIMIT = 150;
const BABIES_COUNT_KEY = 'baby_tracker_babies_count';

interface StoredMember {
  email: string;
  role: string;
}

@Injectable({ providedIn: 'root' })
export class FirestoreStore {
  private readonly app = initializeApp(environment.firebase);
  private readonly auth = getAuth(this.app);
  private readonly db = initializeFirestore(this.app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });

  private unsubFamily: Unsubscribe | null = null;
  private unsubBabies: Unsubscribe | null = null;
  private unsubFeedings: Unsubscribe | null = null;

  readonly currentUser = signal<User | null>(null);
  readonly familyId = signal<string | null>(null);
  readonly feedingIntervalHours = signal<number>(DEFAULT_FEEDING_INTERVAL_HOURS);
  readonly babies = signal<BabyConfig[]>([]);
  readonly skeletonSlots = signal<number[]>(this.readSkeletonSlots());
  readonly records = signal<FeedingRecord[]>([]);
  readonly members = signal<FamilyMember[]>([]);
  readonly isAuthReady = signal<boolean>(false);
  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  readonly isAuthenticated = computed(() => !!this.currentUser());
  readonly hasLoadedOnce = signal<boolean>(false);
  readonly babiesLoaded = signal<boolean>(false);
  readonly needsOnboarding = computed(
    () =>
      this.isAuthenticated() &&
      this.hasLoadedOnce() &&
      this.babiesLoaded() &&
      !this.isLoading() &&
      this.babies().length === 0,
  );

  constructor() {
    this.initAuth();
  }

  private async withLoading<T>(task: () => Promise<T>): Promise<T> {
    this.isLoading.set(true);
    try {
      return await task();
    } finally {
      this.isLoading.set(false);
    }
  }

  private initAuth(): void {
    void setPersistence(this.auth, browserLocalPersistence);

    onAuthStateChanged(this.auth, (user) => {
      if (user) {
        this.currentUser.set(user);
        void this.onSignIn(user);
      } else {
        this.resetState();
      }
      this.isAuthReady.set(true);
    });
  }

  private clearSubscriptions(): void {
    this.unsubFamily?.();
    this.unsubBabies?.();
    this.unsubFeedings?.();
    this.unsubFamily = null;
    this.unsubBabies = null;
    this.unsubFeedings = null;
  }

  private resetState(): void {
    this.clearSubscriptions();
    this.currentUser.set(null);
    this.familyId.set(null);
    this.hasLoadedOnce.set(false);
    this.babiesLoaded.set(false);
    this.feedingIntervalHours.set(DEFAULT_FEEDING_INTERVAL_HOURS);
    this.babies.set([]);
    this.records.set([]);
    this.members.set([]);
    this.syncBabiesCount(1);
  }

  async login(): Promise<void> {
    this.error.set(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    try {
      await signInWithPopup(this.auth, provider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request') {
        await signInWithRedirect(this.auth, provider);
        return;
      }
      const msg = err instanceof Error ? err.message : 'неизвестная ошибка';
      this.error.set('Не удалось открыть вход через Google: ' + msg);
    }
  }

  async logout(): Promise<void> {
    await signOut(this.auth);
  }

  private async onSignIn(user: User): Promise<void> {
    if (this.familyId()) return;

    this.error.set(null);
    await this.withLoading(async () => {
      try {
        const email = (user.email || '').toLowerCase().trim();
        const cacheKey = `baby_tracker_fb_family_${user.uid}`;
        let fId = localStorage.getItem(cacheKey);

        if (!fId && email) {
          const invitedQuery = query(
            collection(this.db, 'families'),
            where('memberEmails', 'array-contains', email),
            limit(1),
          );
          const snap = await getDocs(invitedQuery);
          if (!snap.empty) {
            fId = snap.docs[0].id;
          }
        }

        if (!fId) {
          fId = user.uid;
          const familyRef = doc(this.db, 'families', fId);
          const existing = await getDoc(familyRef);

          if (!existing.exists()) {
            const defaultRole = localStorage.getItem('baby_tracker_role') || 'Папа';
            await setDoc(familyRef, {
              feedingIntervalHours: DEFAULT_FEEDING_INTERVAL_HOURS,
              memberEmails: email ? [email] : [],
              members: email ? [{ email, role: defaultRole }] : [],
              createdAt: new Date().toISOString(),
            });
          }
        }

        localStorage.setItem(cacheKey, fId);
        this.familyId.set(fId);
        this.subscribeFamily(fId);
      } catch (err: unknown) {
        localStorage.removeItem(`baby_tracker_fb_family_${user.uid}`);
        const msg = err instanceof Error ? err.message : 'неизвестная ошибка';
        this.error.set(`Ошибка подключения к Firestore: ${msg}`);
      } finally {
        this.hasLoadedOnce.set(true);
      }
    });
  }

  private subscribeFamily(fId: string): void {
    this.clearSubscriptions();

    this.unsubFamily = onSnapshot(
      doc(this.db, 'families', fId),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        if (data['feedingIntervalHours']) {
          this.feedingIntervalHours.set(Number(data['feedingIntervalHours']));
        }
        this.updateMembersFromDoc((data['members'] as StoredMember[]) || []);
      },
      (err) => {
        this.error.set(`Ошибка синхронизации семьи: ${err.message}`);
      },
    );

    const babiesQuery = query(
      collection(this.db, 'families', fId, 'babies'),
      orderBy('sortOrder', 'asc'),
    );
    this.unsubBabies = onSnapshot(
      babiesQuery,
      (snap) => {
        const mapped = snap.docs.map((d, idx) => this.mapBaby(d.id, d.data(), idx));
        this.babies.set(mapped);
        this.babiesLoaded.set(true);
        this.syncBabiesCount(mapped.length);
      },
      (err) => {
        this.error.set(`Ошибка загрузки списка детей: ${err.message}`);
      },
    );

    const feedingsQuery = query(
      collection(this.db, 'families', fId, 'feedings'),
      orderBy('fedAt', 'desc'),
      limit(RECORDS_LIMIT),
    );
    this.unsubFeedings = onSnapshot(
      feedingsQuery,
      (snap) => {
        this.records.set(snap.docs.map((d) => this.mapRecord(d.id, d.data())));
      },
      (err) => {
        this.error.set(`Ошибка загрузки записей: ${err.message}`);
      },
    );
  }

  async syncAll(): Promise<void> {}

  async ensureRealtime(): Promise<void> {
    const fId = this.familyId();
    if (fId && !this.unsubFamily) {
      this.subscribeFamily(fId);
    }
  }

  async saveFeedingInterval(hours: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const prev = this.feedingIntervalHours();
    this.feedingIntervalHours.set(hours);

    try {
      await updateDoc(doc(this.db, 'families', fId), {
        feedingIntervalHours: hours,
      });
    } catch (err) {
      this.feedingIntervalHours.set(prev);
      this.error.set('Не удалось сохранить интервал кормления');
      throw err;
    }
  }

  async saveBabies(drafts: DraftBaby[]): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const rows = drafts
      .map((d) => ({ ...d, name: d.name.trim() }))
      .filter((d) => d.name.length > 0)
      .slice(0, MAX_BABIES)
      .map((item, idx) => ({
        id: item.id || `baby_${Date.now()}_${idx}_${fId.slice(0, 6)}`,
        name: item.name,
        accentColor: item.accentColor,
        bgTint: item.bgTint,
        sortOrder: idx,
        birthDate: item.birthDate || null,
        weightGrams: item.weightGrams || null,
      }));

    await this.withLoading(async () => {
      const batch = writeBatch(this.db);
      const keptIds = new Set(rows.map((r) => r.id));

      for (const existing of this.babies()) {
        if (!keptIds.has(existing.id)) {
          batch.delete(doc(this.db, 'families', fId, 'babies', existing.id));
        }
      }

      for (const row of rows) {
        const { id, ...payload } = row;
        batch.set(doc(this.db, 'families', fId, 'babies', id), payload, { merge: true });
      }

      await batch.commit();
    });
  }

  async saveMemberRole(email: string, role: string): Promise<void> {
    const fId = this.familyId();
    const cleanEmail = email.trim().toLowerCase();
    if (!fId || !cleanEmail) return;

    const familyRef = doc(this.db, 'families', fId);
    const snap = await getDoc(familyRef);
    const current: StoredMember[] = snap.exists()
      ? (snap.data()['members'] as StoredMember[]) || []
      : [];

    const next = current.filter((m) => m.email.toLowerCase() !== cleanEmail);
    next.push({ email: cleanEmail, role: role.trim() || 'Близкий' });

    await updateDoc(familyRef, {
      members: next,
      memberEmails: next.map((m) => m.email.toLowerCase()),
    });
  }

  async removeMember(email: string): Promise<void> {
    const fId = this.familyId();
    const cleanEmail = email.trim().toLowerCase();
    if (!fId || !cleanEmail) return;

    const familyRef = doc(this.db, 'families', fId);
    const snap = await getDoc(familyRef);
    if (!snap.exists()) return;

    const current: StoredMember[] = (snap.data()['members'] as StoredMember[]) || [];
    const next = current.filter((m) => m.email.toLowerCase() !== cleanEmail);

    await updateDoc(familyRef, {
      members: next,
      memberEmails: next.map((m) => m.email.toLowerCase()),
    });
  }

  async addFeeding(baby: BabyConfig, date: Date, volumeMl: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const feedingRef = doc(collection(this.db, 'families', fId, 'feedings'));
    await setDoc(feedingRef, {
      babyId: baby.id,
      babyName: baby.name,
      volumeMl,
      fedAt: date.toISOString(),
      createdByEmail: this.normalizedUserEmail() || null,
    });
  }

  async deleteRecord(id: string): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    await deleteDoc(doc(this.db, 'families', fId, 'feedings', id));
  }

  async updateRecordVolume(recordId: string, volumeMl: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    try {
      await updateDoc(doc(this.db, 'families', fId, 'feedings', recordId), {
        volumeMl,
      });
    } catch (err) {
      this.error.set('Не удалось обновить объём');
      throw err;
    }
  }

  private updateMembersFromDoc(rawMembers: StoredMember[]): void {
    const me = this.normalizedUserEmail();
    const activeEmails = new Set(
      this.records()
        .map((r) => (r.createdByEmail || '').toLowerCase().trim())
        .filter(Boolean),
    );

    const list: FamilyMember[] = rawMembers.map((row) => {
      const email = (row.email || '').toLowerCase().trim();
      const isMe = email === me;
      return {
        email,
        role: row.role && row.role !== 'parent' ? row.role : isMe ? 'Папа' : 'Мама',
        isCurrentUser: isMe,
        hasRecords: isMe || activeEmails.has(email),
      };
    });

    if (me && !list.some((m) => m.isCurrentUser)) {
      list.unshift({
        email: me,
        role: localStorage.getItem('baby_tracker_role') || 'Папа',
        isCurrentUser: true,
        hasRecords: true,
      });
    }

    this.members.set(list);
  }

  private readSkeletonSlots(): number[] {
    const count = Math.min(
      MAX_BABIES,
      Math.max(1, Number(localStorage.getItem(BABIES_COUNT_KEY)) || 1),
    );
    return Array.from({ length: count }, (_, i) => i);
  }

  private syncBabiesCount(count: number): void {
    const safeCount = Math.min(MAX_BABIES, Math.max(1, count || 1));
    localStorage.setItem(BABIES_COUNT_KEY, String(safeCount));
    this.skeletonSlots.set(Array.from({ length: safeCount }, (_, i) => i));
  }

  private normalizedUserEmail(): string {
    return (this.currentUser()?.email || '').toLowerCase().trim();
  }

  private mapBaby(id: string, row: Record<string, unknown>, idx: number): BabyConfig {
    const fb = BABY_PALETTE[idx % BABY_PALETTE.length];
    return {
      id,
      name: String(row['name'] || ''),
      accentColor: String(row['accentColor'] || fb.accentColor),
      bgTint: String(row['bgTint'] || fb.bgTint),
      birthDate: (row['birthDate'] as string | null) ?? null,
      weightGrams: (row['weightGrams'] as number | null) ?? null,
    };
  }

  private mapRecord(id: string, row: Record<string, unknown>): FeedingRecord {
    const fedAt = String(row['fedAt'] || new Date().toISOString());
    const d = new Date(fedAt);
    return {
      id,
      timestamp: fedAt,
      dateDisplay: d.toLocaleDateString('ru-RU'),
      timeDisplay: d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
      babyId: String(row['babyId'] || ''),
      babyName: String(row['babyName'] || ''),
      volumeMl: Number(row['volumeMl'] || 0),
      createdByEmail: (row['createdByEmail'] as string | null) ?? null,
    };
  }
}
