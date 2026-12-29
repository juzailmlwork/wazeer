// Precision rules for figures typed into the app:
//
//   weights          at most 1 decimal  (12.5 kg)
//   money (Rs)       whole rupees       (purchase and sale prices, expenses, income,
//                                       salary, Payable/Receivable)
//   averages (Rs/kg) up to 2 decimals   (worked out, never typed)
//
// The input helpers take what a number field gives back and trim it to the rule while
// typing, so a third decimal or a cent simply cannot be entered.

// "12.345" -> "12.3", "7." stays "7." so typing the point is not swallowed.
export const oneDecimalInput = (v) => {
  const m = String(v ?? '').match(/^-?\d*(\.\d?)?/);
  return m ? m[0] : '';
};

// "1500.75" -> "1500"
export const wholeInput = (v) => String(v ?? '').replace(/\..*$/, '');

export const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
export const roundRs = (n) => Math.round(Number(n) || 0);
export const round2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// Display helpers.
export const fmtRs = (n) => roundRs(n).toLocaleString('en-US');
export const fmtKg = (n) => round1(n).toLocaleString('en-US', { maximumFractionDigits: 1 });
export const fmtRate = (n) => round2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
