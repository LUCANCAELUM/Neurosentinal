import { z } from 'zod';

export const RegisterSchema = z
  .object({
    email: z
      .string()
      .trim()
      .max(200)
      .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Invalid email address'),
    name: z.string().trim().min(1).max(80),
    password: z.string().trim().min(10).max(200),
    role: z.enum(['patient', 'caregiver', 'clinician']),
  })
  .strict();

export const LoginSchema = z
  .object({
    email: z.string().trim().max(200),
    password: z.string().trim().max(200),
  })
  .strict();

export const SeizureSchema = z
  .object({
    duration_seconds: z.number().int().min(0).max(86400).nullable().optional().default(null),
    awareness: z.enum(['aware', 'impaired', 'unknown']).optional().default('unknown'),
    description: z.string().trim().max(2000).optional().default(''),
  })
  .strict();

export const AuraSchema = z
  .object({
    symptom: z.string().trim().min(1).max(80),
  })
  .strict();

export const SleepSchema = z
  .object({
    hours: z.number().min(0).max(24),
  })
  .strict();

export const MedicationSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    dose: z.string().trim().min(1).max(40),
    schedule_times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).max(8).optional(),
    reminders_enabled: z.boolean().optional(),
  })
  .strict();

export const DoseSchema = z
  .object({
    medication_id: z.union([z.number().int(), z.string().min(1).max(128)]),
    status: z.enum(['taken', 'missed']),
  })
  .strict();

export const AlertSchema = z
  .object({
    message: z.string().trim().max(500).optional().default(''),
    seizure_status: z.string().trim().max(80).optional(),
    elapsed_seconds: z.number().int().min(0).max(86400).nullable().optional(),
    gps: z
      .object({
        lat: z.number().min(-90).max(90),
        lon: z.number().min(-180).max(180),
        accuracy_m: z.number().min(0).max(100000).nullable().optional(),
        source: z.string().trim().max(48).optional(),
        maps_url: z.string().trim().max(240).optional(),
      })
      .optional(),
    contacts_notified: z.array(z.string().trim().max(100)).max(20).optional(),
    telemetry: z.record(z.string(), z.unknown()).optional(),
    trigger: z.string().trim().max(48).optional(),
  })
  .strict();

export const KIND_SCHEMAS = {
  seizure: SeizureSchema,
  aura: AuraSchema,
  sleep: SleepSchema,
  medication: MedicationSchema,
  dose: DoseSchema,
  alert: AlertSchema,
} as const;

const OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

export const NewRecordSchema = z
  .object({
    kind: z.enum(['seizure', 'aura', 'sleep', 'medication', 'dose', 'alert']),
    occurred_at: z
      .string()
      .trim()
      .superRefine((val, ctx) => {
        if (!OFFSET_RE.test(val)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'timestamp needs a UTC offset' });
          return;
        }
        const ms = Date.parse(val);
        if (Number.isNaN(ms)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'invalid timestamp' });
          return;
        }
        if (ms > Date.now() + 5 * 60 * 1000) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'timestamp is in the future' });
        }
      }),
    body: z.record(z.string(), z.unknown()),
    client_id: z.string().trim().max(64).nullable().optional().default(null),
  })
  .strict();

export const ReviewSchema = z
  .object({
    label: z.enum(['confirmed', 'suspected', 'not_seizure', 'insufficient']),
  })
  .strict();

export const GrantSchema = z
  .object({
    email: z.string().trim().max(200),
  })
  .strict();

export const SafetyPlanSchema = z
  .object({
    emergency_number: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{3,15}$/, 'Emergency number must be 3 to 15 digits (optional leading +)'),
    notes: z.string().trim().max(2000).optional().default(''),
  })
  .strict();
