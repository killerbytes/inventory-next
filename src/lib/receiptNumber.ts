/**
 * Pre-printed receipt booklets restart their numbering, so receipts from the second
 * booklet onward carry a booklet code (`B2-0001`) to keep order numbers unique.
 */
const BOOKLET_CODE = /^B(\d+)-/i;

/** Booklet 1 is the original booklet, whose numbers carry no code. */
export const getBookletCode = (receiptNumber?: string | null) =>
  Number(receiptNumber?.match(BOOKLET_CODE)?.[1] ?? 1);

/** The code to prefill for a booklet; empty for the original booklet. */
export const getBookletPrefix = (code: number) => (code > 1 ? `B${code}-` : "");

/**
 * Trims and uppercases the booklet code, so one paper receipt can't be saved as
 * both `b2-0001` and `B2-0001` (the unique constraint is case-sensitive).
 */
export const normalizeReceiptNumber = (receiptNumber: string) =>
  receiptNumber.trim().replace(BOOKLET_CODE, (code) => code.toUpperCase());

export const withBookletCode = (receiptNumber: string, code: number) =>
  `B${code}-${receiptNumber.replace(BOOKLET_CODE, "")}`;

/** True for a prefilled code whose receipt number was never typed, e.g. `B2-`. */
export const isBookletCodeOnly = (receiptNumber?: string | null) =>
  /^B\d+-$/i.test(receiptNumber?.trim() ?? "");
