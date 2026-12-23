// src/core/money.ts
// All amounts are whole kobo. 1 naira = 100 kobo.

export const KOBO = 100;
export const naira = (n: number): number => Math.round(n * KOBO);

export const formatNaira = (kobo: number): string => {
  const whole = Math.floor(Math.abs(kobo) / KOBO);
  const rest = Math.abs(kobo) % KOBO;
  const body = whole.toLocaleString("en-NG");
  const sign = kobo < 0 ? "-" : "";
  return rest === 0 ? `${sign}₦${body}` : `${sign}₦${body}.${String(rest).padStart(2, "0")}`;
};
