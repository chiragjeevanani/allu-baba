/**
 * Keeps only the 10 digits of an Indian mobile number as it is typed or pasted, so "+91 98765 43210" and
 * "098765 43210" both become 9876543210. Shared by the app and the website.
 */
export function phoneDigits(value) {
  const digits = String(value).replace(/\D/g, '');
  return (digits.length > 10 ? digits.replace(/^(91|0)/, '') : digits).slice(0, 10);
}

/** Indian mobile numbers have 10 digits and start with 6, 7, 8 or 9. */
export const isMobile = digits => /^[6-9]\d{9}$/.test(digits);
