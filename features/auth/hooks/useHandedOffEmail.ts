"use client";

import { useEffect, useState } from "react";
import { clearEmail, peekEmail, type EmailStep } from "@/features/auth/lib/emailHandoff";

/**
 * The address the previous auth step handed over, or null (#565). It is used
 * once: the first render reads it, then it's cleared. Reading and clearing are
 * separate because React may run the initializer more than once.
 */
export function useHandedOffEmail(step: EmailStep): string | null {
  const [email] = useState(() => peekEmail(step));
  useEffect(() => clearEmail(step), [step]);
  return email;
}
