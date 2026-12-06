import { z } from 'zod';

export const phoneNumberSchema = z.string().trim().max(40).regex(/^\+?[0-9\s().-]*$/).refine((value) => {
  if (!value) return true;
  const digitCount = value.replace(/\D/g, '').length;
  return digitCount >= 8 && digitCount <= 15;
});

export const nullablePhoneNumberSchema = phoneNumberSchema.nullable();
