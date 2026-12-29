// Precision rules for figures as they are saved (the forms apply the same ones while
// typing; see frontend/src/utils/numbers.js):
//
//   weights          1 decimal
//   money (Rs)       whole rupees
//   rates (Rs/kg)    2 decimals, always worked out from the rounded total and weight
//
// Applied here as well so an old page still open on someone's phone, or any other caller,
// cannot store a figure the rules don't allow. Existing records are left as they were.

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const roundRs = (n) => Math.round(Number(n) || 0);
const round2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;

// Purchase and sale line items. Returns the cleaned items and their grand total, so the
// grand total always equals the sum of the lines it is made of.
function normalizeItems(items) {
  const clean = items.map((item) => {
    const weight = round1(item.weight);
    const totalPrice = roundRs(item.totalPrice);
    return {
      ...item,
      weight,
      totalPrice,
      pricePerKg: weight > 0 ? round2(totalPrice / weight) : round2(item.pricePerKg),
    };
  });
  return { items: clean, grandTotal: clean.reduce((s, i) => s + i.totalPrice, 0) };
}

module.exports = { round1, roundRs, round2, normalizeItems };
