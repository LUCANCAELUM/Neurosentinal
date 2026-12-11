// Security specification test vectors verifying that all Dirty Dozen payloads
// are rejected by firestore.rules (to be run against the Firestore emulator if available).
export const DIRTY_DOZEN_CASES = [
  { name: '1. Unauthenticated read of patient records', expect: 'PERMISSION_DENIED' },
  { name: '2. Cross-user read of /users/{other}/private/info', expect: 'PERMISSION_DENIED' },
  { name: '3. List query on /emailDirectory', expect: 'PERMISSION_DENIED' },
  { name: '4. Spoofed uid on /emailDirectory write', expect: 'PERMISSION_DENIED' },
  { name: '5. Self-granting /grants/{victim}_{attacker}', expect: 'PERMISSION_DENIED' },
  { name: '6. Invalid memberRole=patient in /grants', expect: 'PERMISSION_DENIED' },
  { name: '7. Caregiver listing sleep/medication/eeg records', expect: 'PERMISSION_DENIED' },
  { name: '8. Caregiver writing medication record', expect: 'PERMISSION_DENIED' },
  { name: '9. Clinician writing seizure record', expect: 'PERMISSION_DENIED' },
  { name: '10. Caregiver reviewing seizure record', expect: 'PERMISSION_DENIED' },
  { name: '11. Ghost field injection on user/record payload', expect: 'PERMISSION_DENIED' },
  { name: '12. Client-forged createdAt or oversized ID/string', expect: 'PERMISSION_DENIED' },
] as const;
