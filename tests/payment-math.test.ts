import test from "node:test";
import assert from "node:assert/strict";
import {
  payingTotal,
  splitPayment,
  toUsd,
  withinCent,
} from "../src/features/pos/payment-math";

test("dollar amounts are shown at the nearest cent, never rounded up", () => {
  // 41,000 + 14,000 = 55,000 ៛ at 4,100: the cart shows $13.41, not $13.42.
  assert.equal(toUsd(55000, 4100), 13.41);
  assert.equal(toUsd(14000, 4100), 3.41);
  assert.equal(toUsd(41000, 4100), 10);
  assert.equal(toUsd(13120, 4100), 3.2);
  assert.equal(toUsd(0, 4100), 0);
});

test("a cent rounding difference settles a dollar payment", () => {
  const rate = 4100;
  const due = 55000;
  // $13.41 is 54,981 ៛, 19 ៛ (under a cent) short of 55,000 ៛.
  const short = [{ method: "Cash", riel: 0, usd: 13.41 }];
  assert.equal(payingTotal(short, rate), 54981);
  assert.equal(withinCent(short, payingTotal(short, rate), due, rate), true);
  // $13.40 is 60 ៛ short: more than a cent, so it does not cover the total.
  const tooLow = [{ method: "Cash", riel: 0, usd: 13.4 }];
  assert.equal(withinCent(tooLow, payingTotal(tooLow, rate), due, rate), false);
  // Riel typed without dollars must match exactly.
  const rielOnly = [{ method: "Cash", riel: 54981, usd: 0 }];
  assert.equal(
    withinCent(rielOnly, payingTotal(rielOnly, rate), due, rate),
    false,
  );
  // Exactly one cent over is real change, not the cent-rounding allowance.
  assert.equal(
    withinCent(
      [{ method: "Cash", riel: 0, usd: 3.21 }],
      payingTotal([{ method: "Cash", riel: 0, usd: 3.21 }], rate),
      13120,
      rate,
    ),
    false,
  );
});

test("split payments add up to the exact riel total after cent rounding", () => {
  const rate = 4100;
  const due = 55000;
  // One dollar row: 54,981 ៛ is applied as the full 55,000 ៛.
  assert.deepEqual(
    splitPayment([{ method: "Cash", riel: 0, usd: 13.41 }], rate, due, true),
    [{ method: "Cash", amount: 55000 }],
  );
  // Card $10 + cash $3.41 = $13.41 as shown; the 19 ៛ difference lands on
  // the last part so the sale is paid in full.
  assert.deepEqual(
    splitPayment(
      [
        { method: "Card", riel: 0, usd: 10 },
        { method: "Cash", riel: 0, usd: 3.41 },
      ],
      rate,
      due,
      true,
    ),
    [
      { method: "Card", amount: 41000 },
      { method: "Cash", amount: 14000 },
    ],
  );
  assert.equal(
    splitPayment(
      [{ method: "Cash", riel: 0, usd: 13.41 }],
      rate,
      due,
      false,
    ).reduce((sum, part) => sum + part.amount, 0),
    54981,
  );
  // Overpaying by less than a cent stays capped at the payable total.
  assert.deepEqual(
    splitPayment([{ method: "Cash", riel: 0, usd: 13.42 }], rate, due, true),
    [{ method: "Cash", amount: 55000 }],
  );
  // Riel cash still settles its own exact amount.
  assert.deepEqual(
    splitPayment([{ method: "Cash", riel: 55000, usd: 0 }], rate, due, false),
    [{ method: "Cash", amount: 55000 }],
  );
});
