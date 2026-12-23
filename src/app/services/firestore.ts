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
  type Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { environment } from '../../environments/environment';
import {
  BabyConfig,
  DEFAULT_FEEDING_INTERVAL_HOURS,
  DraftBaby,
  FamilyMember,
} from '../models/feeding.model';
import {
  BABIES_COUNT_KEY,
  buildMembersList,
  type CachedFeedingRecord,
  INITIAL_RECORDS_LIMIT,
  mapBabyDoc,
  mapRecordDoc,
  MAX_BABIES,
  MAX_LOCAL_RECORDS,
  readLocalRecords,
  type StoredMember,
  writeLocalRecords,
} from './firestore-helpers';

@Injectable({ providedIn: 'root' })
export class FirestoreStore {
  private readonly app = initializeApp(environment.firebase);
  private readonly auth = getAuth(this.app);
  private readonly db = initializeFirestore(this.app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });

  private unsubs: Unsubscribe[] = [];

  readonly currentUser = signal<User | null>(null);
  readonly familyId = signal<string | null>(null);
  readonly feedingIntervalHours = signal<number>(DEFAULT_FEEDING_INTERVAL_HOURS);
  readonly babies = signal<BabyConfig[]>([]);
  readonly skeletonSlots = signal<number[]>(this.readSkeletonSlots());
  readonly records = signal<CachedFeedingRecord[]>([]);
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

  private async withLoading<T>(task: () => Promise<T>): Promise<T> {
    this.isLoading.set(true);
    try {
      return await task();
    } finally {
      this.isLoading.set(false);
    }
  }

  private clearSubscriptions(): void {
    for (const unsub of this.unsubs) unsub();
    this.unsubs = [];
  }

  private resetState(): void {
    this.clearSubscriptions();
    this.currentUser.set(null);
    this.familyId.set(null);
    this.error.set(null);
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
    this.clearSubscriptions();
    const uid = this.currentUser()?.uid;
    const fId = this.familyId();
    if (uid) localStorage.removeItem(`baby_tracker_fb_family_${uid}`);
    if (fId) localStorage.removeItem(`baby_tracker_records_${fId}`);
    await signOut(this.auth);
    this.resetState();
  }

  private async onSignIn(user: User): Promise<void> {
    if (this.familyId()) return;

    this.error.set(null);
    await this.withLoading(async () => {
      try {
        const email = this.normalizedUserEmail();
        const cacheKey = `baby_tracker_fb_family_${user.uid}`;
        let fId = localStorage.getItem(cacheKey);

        if (!fId && email) {
          const invitedQuery = query(
            collection(this.db, 'families'),
            where('memberEmails', 'array-contains', email),
            limit(1),
          );
          const snap = await getDocs(invitedQuery);
          if (!snap.empty) fId = snap.docs[0].id;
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

    const unsubFamily = onSnapshot(
      doc(this.db, 'families', fId),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        if (data['feedingIntervalHours']) {
          this.feedingIntervalHours.set(Number(data['feedingIntervalHours']));
        }
        const raw = (data['members'] as StoredMember[]) || [];
        this.members.set(buildMembersList(raw, this.normalizedUserEmail(), this.records()));
      },
      (err) => this.error.set(`Ошибка синхронизации семьи: ${err.message}`),
    );

    const babiesQuery = query(
      collection(this.db, 'families', fId, 'babies'),
      orderBy('sortOrder', 'asc'),
    );
    const unsubBabies = onSnapshot(
      babiesQuery,
      (snap) => {
        const mapped = snap.docs.map((d, idx) => mapBabyDoc(d.id, d.data(), idx));
        this.babies.set(mapped);
        this.babiesLoaded.set(true);
        this.syncBabiesCount(mapped.length);
      },
      (err) => {
        const uid = this.currentUser()?.uid;
        if (err.code === 'permission-denied' && uid && fId !== uid) {
          localStorage.removeItem(`baby_tracker_fb_family_${uid}`);
          this.familyId.set(null);
          const user = this.currentUser();
          if (user) void this.onSignIn(user);
          return;
        }
        this.error.set(`Ошибка загрузки списка детей: ${err.message}`);
      },
    );

    this.unsubs = [unsubFamily, unsubBabies];
    void this.initDeltaFeedings(fId);
  }

  private async initDeltaFeedings(fId: string): Promise<void> {
    let localList = readLocalRecords(fId);
    if (localList.length > 0) {
      this.records.set(localList.filter((r) => !r.deleted));
    } else {
      // Первичная загрузка на новом устройстве (1 раз)
      const initialQuery = query(
        collection(this.db, 'families', fId, 'feedings'),
        orderBy('fedAt', 'desc'),
        limit(INITIAL_RECORDS_LIMIT),
      );
      const snap = await getDocs(initialQuery);
      localList = snap.docs.map((d) => mapRecordDoc(d.id, d.data())).filter((r) => !r.deleted);
      writeLocalRecords(fId, localList);
      this.records.set(localList);
    }

    // Находим максимальную отметку времени в локальном кэше (с запасом 10 сек на рассинхрон часов)
    const maxUpdatedMs = localList.reduce((max, r) => {
      const t = Date.parse(r.updatedAt || r.timestamp);
      return Number.isFinite(t) && t > max ? t : max;
    }, 0);
    const cursorIso =
      maxUpdatedMs > 0
        ? new Date(maxUpdatedMs - 10_000).toISOString()
        : new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // Подписка ТОЛЬКО на новые и изменённые записи после cursorIso
    const deltaQuery = query(
      collection(this.db, 'families', fId, 'feedings'),
      where('updatedAt', '>', cursorIso),
      orderBy('updatedAt', 'asc'),
    );

    const unsubFeedings = onSnapshot(
      deltaQuery,
      (snap) => {
        if (snap.empty) return;
        const map = new Map<string, CachedFeedingRecord>(
          readLocalRecords(fId).map((r) => [r.id, r]),
        );

        for (const docSnap of snap.docs) {
          const item = mapRecordDoc(docSnap.id, docSnap.data());
          if (item.deleted) {
            map.delete(item.id);
          } else {
            map.set(item.id, item);
          }
        }

        const merged = Array.from(map.values())
          .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
          .slice(0, MAX_LOCAL_RECORDS);

        writeLocalRecords(fId, merged);
        this.records.set(merged);
      },
      (err) => this.error.set(`Ошибка загрузки записей: ${err.message}`),
    );

    this.unsubs.push(unsubFeedings);
  }

  async syncAll(): Promise<void> {}

  async ensureRealtime(): Promise<void> {
    const fId = this.familyId();
    if (fId && this.unsubs.length === 0) {
      this.subscribeFamily(fId);
    }
  }

  async saveFeedingInterval(hours: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const prev = this.feedingIntervalHours();
    this.feedingIntervalHours.set(hours);
    try {
      await updateDoc(doc(this.db, 'families', fId), { feedingIntervalHours: hours });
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

    const next = this.members()
      .filter((m) => m.email !== cleanEmail)
      .map((m) => ({ email: m.email, role: m.role }));
    next.push({ email: cleanEmail, role: role.trim() || 'Близкий' });

    await updateDoc(doc(this.db, 'families', fId), {
      members: next,
      memberEmails: next.map((m) => m.email),
    });
  }

  async removeMember(email: string): Promise<void> {
    const fId = this.familyId();
    const cleanEmail = email.trim().toLowerCase();
    if (!fId || !cleanEmail) return;

    const next = this.members()
      .filter((m) => m.email !== cleanEmail)
      .map((m) => ({ email: m.email, role: m.role }));

    await updateDoc(doc(this.db, 'families', fId), {
      members: next,
      memberEmails: next.map((m) => m.email),
    });
  }

  async addFeeding(baby: BabyConfig, date: Date, volumeMl: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    const nowIso = new Date().toISOString();
    await setDoc(doc(collection(this.db, 'families', fId, 'feedings')), {
      babyId: baby.id,
      babyName: baby.name,
      volumeMl,
      fedAt: date.toISOString(),
      updatedAt: nowIso,
      deleted: false,
      createdByEmail: this.normalizedUserEmail() || null,
    });
  }

  async deleteRecord(id: string): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    // Мягкое удаление с обновлением updatedAt, чтобы второй телефон сразу убрал запись из кэша
    await updateDoc(doc(this.db, 'families', fId, 'feedings', id), {
      deleted: true,
      updatedAt: new Date().toISOString(),
    });
  }

  async updateRecordVolume(recordId: string, volumeMl: number): Promise<void> {
    const fId = this.familyId();
    if (!fId) return;

    try {
      await updateDoc(doc(this.db, 'families', fId, 'feedings', recordId), {
        volumeMl,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      this.error.set('Не удалось обновить объём');
      throw err;
    }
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
}
