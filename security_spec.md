# NeuroSentinel Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: Any unmatched path is denied read and write.
2. **Owner-Only Profile & PII**: `/users/{userId}` and `/users/{userId}/private/info` are readable and writable only by `request.auth.uid == userId`.
3. **No Directory Scraping**: `/emailDirectory/{emailHash}` forbids `list` queries and stores no PII (`email` is hashed into the document ID).
4. **Master Gate on Patient Data**: Access to `/patients/{patientId}` and its subcollections (`records`, `reviews`, `audits`) requires either `patientId == request.auth.uid` or an active `/grants/{patientId + '_' + request.auth.uid}` document.
5. **Role-Enforced RBAC**:
   - `caregiver` grants can only read `seizure`, `aura`, and `alert` records; can create `seizure` and `aura` records; and can only create `confirmed` reviews on `alert` records.
   - `clinician` grants can read all record kinds, cannot create records, and can review `seizure` and `alert` records.
   - `patient` owners have full control over their workspace, records, grants, and audits.
6. **Strict Payload & Temporal Validation**: Every `create` and `update` enforces `hasAll` + `hasOnly` keys, string/map size bounds, `isValidId()`, and server timestamp `request.time`.

## 2. Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. Unauthenticated read/write to `/patients/{pid}/records/{rid}`.
2. User A reading User B's `/users/{B}/private/info` PII document.
3. Attempting `list` on `/emailDirectory` to scrape user hashes.
4. User A creating `/emailDirectory/{hash}` with `uid: "victimUid"` (identity spoofing).
5. User A creating `/grants/{B}_{A}` with `patientId: B` (self-granting access to another patient).
6. User A creating `/grants/{A}_{B}` with `memberRole: "patient"` (invalid role escalation).
7. Caregiver querying `/patients/{pid}/records` for `sleep`, `medication`, or `eeg` records.
8. Caregiver creating a `medication` or `eeg` record in `/patients/{pid}/records`.
9. Clinician creating a `seizure` record in `/patients/{pid}/records`.
10. Caregiver submitting a `not_seizure` review on a `seizure` record.
11. Injecting a ghost field `isAdmin: true` into `/users/{uid}` or `/patients/{pid}/records/{rid}` (shadow update/create).
12. Creating a record with client-forged `createdAt` not equal to `request.time`, or an oversized string (> max length) or invalid document ID.
