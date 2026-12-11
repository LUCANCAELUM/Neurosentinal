export type Role = 'patient' | 'caregiver' | 'clinician';
export type RecordKind = 'seizure' | 'aura' | 'sleep' | 'medication' | 'dose' | 'alert' | 'eeg';
export type ReviewLabel = 'confirmed' | 'suspected' | 'not_seizure' | 'insufficient';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  passwordHash: string;
}

export interface Session {
  tokenHash: string;
  userId: number;
  expiresAtMs: number;
}

export interface RecordRow {
  id: number;
  patientId: number;
  kind: RecordKind;
  occurredAt: string;
  body: Record<string, unknown>;
  authorId: number;
  authorRole: Role;
  clientId: string | null;
}

export interface ReviewRow {
  id: number;
  recordId: number;
  reviewerId: number;
  reviewerRole: Role;
  label: ReviewLabel;
  at: string;
}

export interface SafetyPlan {
  emergency_number: string;
  notes: string;
}

export interface AuditRow {
  id: number;
  patientId: number;
  actor: string;
  action: string;
  at: string;
}

class MemoryStore {
  private nextUserId = 1;
  private nextRecordId = 1;
  private nextReviewId = 1;
  private nextAuditId = 1;

  users = new Map<number, User>();
  usersByEmail = new Map<string, number>();
  sessions = new Map<string, Session>();
  grants = new Map<number, Set<number>>(); // patientId -> Set<memberId>
  records = new Map<number, RecordRow>();
  reviews = new Map<number, ReviewRow[]>(); // recordId -> ReviewRow[]
  safetyPlans = new Map<number, SafetyPlan>();
  audits = new Map<number, AuditRow[]>(); // patientId -> AuditRow[]

  findUserByEmail(email: string): User | undefined {
    const id = this.usersByEmail.get(email.toLowerCase());
    return id !== undefined ? this.users.get(id) : undefined;
  }

  createUser(email: string, name: string, role: Role, passwordHash: string): User {
    const lower = email.toLowerCase();
    const id = this.nextUserId++;
    const user: User = { id, email: lower, name, role, passwordHash };
    this.users.set(id, user);
    this.usersByEmail.set(lower, id);
    return user;
  }

  deleteUser(userId: number): void {
    const u = this.users.get(userId);
    if (!u) return;
    this.users.delete(userId);
    this.usersByEmail.delete(u.email);

    for (const [tokenHash, session] of this.sessions.entries()) {
      if (session.userId === userId) {
        this.sessions.delete(tokenHash);
      }
    }

    this.grants.delete(userId);
    for (const members of this.grants.values()) {
      members.delete(userId);
    }

    for (const [recId, rec] of this.records.entries()) {
      if (rec.patientId === userId) {
        this.records.delete(recId);
        this.reviews.delete(recId);
      }
    }

    this.safetyPlans.delete(userId);
    this.audits.delete(userId);
  }

  createSession(tokenHash: string, userId: number, expiresAtMs: number): void {
    this.sessions.set(tokenHash, { tokenHash, userId, expiresAtMs });
  }

  getValidSessionUser(tokenHash: string): User | undefined {
    const s = this.sessions.get(tokenHash);
    if (!s) return undefined;
    if (s.expiresAtMs <= Date.now()) {
      this.sessions.delete(tokenHash);
      return undefined;
    }
    return this.users.get(s.userId);
  }

  deleteSession(tokenHash: string): void {
    this.sessions.delete(tokenHash);
  }

  hasGrant(patientId: number, memberId: number): boolean {
    return this.grants.get(patientId)?.has(memberId) ?? false;
  }

  addGrant(patientId: number, memberId: number): void {
    let set = this.grants.get(patientId);
    if (!set) {
      set = new Set<number>();
      this.grants.set(patientId, set);
    }
    set.add(memberId);
  }

  removeGrant(patientId: number, memberId: number): void {
    this.grants.get(patientId)?.delete(memberId);
  }

  getMembers(patientId: number): User[] {
    const set = this.grants.get(patientId);
    if (!set) return [];
    const out: User[] = [];
    for (const mid of set) {
      const u = this.users.get(mid);
      if (u) out.push(u);
    }
    return out;
  }

  getPatientsForMember(memberId: number): User[] {
    const out: User[] = [];
    for (const [pid, members] of this.grants.entries()) {
      if (members.has(memberId)) {
        const u = this.users.get(pid);
        if (u) out.push(u);
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  findRecordByClientId(patientId: number, clientId: string): RecordRow | undefined {
    for (const rec of this.records.values()) {
      if (rec.patientId === patientId && rec.clientId === clientId) {
        return rec;
      }
    }
    return undefined;
  }

  createRecord(
    patientId: number,
    kind: RecordKind,
    occurredAt: string,
    body: Record<string, unknown>,
    authorId: number,
    authorRole: Role,
    clientId: string | null = null,
  ): RecordRow {
    const id = this.nextRecordId++;
    const rec: RecordRow = {
      id,
      patientId,
      kind,
      occurredAt,
      body,
      authorId,
      authorRole,
      clientId,
    };
    this.records.set(id, rec);
    return rec;
  }

  getRecord(patientId: number, recordId: number): RecordRow | undefined {
    const rec = this.records.get(recordId);
    if (!rec || rec.patientId !== patientId) return undefined;
    return rec;
  }

  deleteRecord(recordId: number): void {
    this.records.delete(recordId);
    this.reviews.delete(recordId);
  }

  getRecordsForPatient(patientId: number, kinds: Set<RecordKind>): RecordRow[] {
    const out: RecordRow[] = [];
    for (const rec of this.records.values()) {
      if (rec.patientId === patientId && kinds.has(rec.kind)) {
        out.push(rec);
      }
    }
    return out;
  }

  addReview(recordId: number, reviewerId: number, reviewerRole: Role, label: ReviewLabel, at: string): void {
    const id = this.nextReviewId++;
    const list = this.reviews.get(recordId) ?? [];
    list.push({ id, recordId, reviewerId, reviewerRole, label, at });
    this.reviews.set(recordId, list);
  }

  getReviews(recordId: number): ReviewRow[] {
    return this.reviews.get(recordId) ?? [];
  }

  getSafetyPlan(patientId: number): SafetyPlan | undefined {
    return this.safetyPlans.get(patientId);
  }

  setSafetyPlan(patientId: number, plan: SafetyPlan): void {
    this.safetyPlans.set(patientId, plan);
  }

  addAudit(patientId: number, actor: string, action: string, at: string): void {
    const list = this.audits.get(patientId) ?? [];
    list.push({ id: this.nextAuditId++, patientId, actor, action, at });
    this.audits.set(patientId, list);
  }

  getRecentAudits(patientId: number, limit = 30): Array<{ actor: string; action: string; at: string }> {
    const list = this.audits.get(patientId) ?? [];
    return list
      .slice(-limit)
      .reverse()
      .map((a) => ({ actor: a.actor, action: a.action, at: a.at }));
  }
}

export const store = new MemoryStore();
