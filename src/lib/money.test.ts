import { describe, it, expect } from "vitest";
import {
  round2,
  computeSaleTotals,
  computeChange,
  dueOf,
  nextInvoiceNo,
} from "./money";

describe("round2 (money)", () => {
  it("rounds to 2 decimals", () => {
    expect(round2(13.64)).toBe(13.64);
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
    expect(round2(0)).toBe(0);
    expect(round2(-1.005)).toBe(-1.0);
  });

  it("keeps already-clean values exact (no drift)", () => {
    expect(round2(13.64)).toBe(13.64);
    expect(round2(50023)).toBe(50023);
    expect(round2(0.1 + 0.2)).toBe(0.3);
  });
});

describe("computeSaleTotals", () => {
  it("computes a simple line (no discount, no tax)", () => {
    const t = computeSaleTotals([{ qty: 2, unitPrice: 20 }]);
    expect(t.subtotal).toBe(40);
    expect(t.discount).toBe(0);
    expect(t.tax).toBe(0);
    expect(t.total).toBe(40);
    expect(t.lines[0].total).toBe(40);
  });

  it("applies tax from the line taxRate", () => {
    // line gross 100, tax 5% → tax 5, total 105
    const t = computeSaleTotals([{ qty: 1, unitPrice: 100, taxRate: 5 }]);
    expect(t.tax).toBe(5);
    expect(t.total).toBe(105);
  });

  it("applies a line discount", () => {
    // gross 40 − discount 6.36 → 33.64
    const t = computeSaleTotals([{ qty: 2, unitPrice: 20, discount: 6.36 }]);
    expect(t.discount).toBe(6.36);
    expect(t.total).toBe(33.64);
    expect(t.lines[0].total).toBe(33.64);
  });

  it("applies an order-level discount", () => {
    const t = computeSaleTotals([{ qty: 1, unitPrice: 100 }], 25);
    expect(t.discount).toBe(25);
    expect(t.total).toBe(75);
  });

  it("clamps a line discount to the line gross (never negative)", () => {
    // discount 999 on a 20 line → clamped to 20 → line total 0, not negative
    const t = computeSaleTotals([{ qty: 1, unitPrice: 20, discount: 999 }]);
    expect(t.lines[0].discount).toBe(20);
    expect(t.lines[0].total).toBe(0);
    expect(t.total).toBeGreaterThanOrEqual(0);
  });

  it("never produces a negative total even with a huge order discount", () => {
    const t = computeSaleTotals([{ qty: 1, unitPrice: 10 }], 9999);
    expect(t.total).toBe(0);
    expect(t.discount).toBe(9999);
  });

  it("computes profit = total − tax − cost", () => {
    // gross 100, cost 60, tax 0 → profit 40
    const t = computeSaleTotals([{ qty: 1, unitPrice: 100, costPrice: 60 }]);
    expect(t.costTotal).toBe(60);
    expect(t.profit).toBe(40);
  });

  it("round-trips 13.64 exactly (no float drift)", () => {
    const t = computeSaleTotals([{ qty: 1, unitPrice: 20, discount: 6.36 }]);
    expect(t.total).toBe(13.64);
    expect(t.lines[0].total).toBe(13.64);
  });

  it("sums multiple lines", () => {
    const t = computeSaleTotals([
      { qty: 3, unitPrice: 10 },
      { qty: 1, unitPrice: 5 },
    ]);
    expect(t.subtotal).toBe(35);
    expect(t.total).toBe(35);
  });
});

describe("computeChange", () => {
  it("returns paid − total when positive", () => {
    expect(computeChange(50, 40)).toBe(10);
  });
  it("returns 0 when underpaid (credit)", () => {
    expect(computeChange(30, 40)).toBe(0);
  });
});

describe("dueOf (credit outstanding)", () => {
  it("returns total − paid when positive", () => {
    expect(dueOf({ total: 100, paid: 40 })).toBe(60);
  });
  it("returns 0 when fully paid or overpaid", () => {
    expect(dueOf({ total: 100, paid: 100 })).toBe(0);
    expect(dueOf({ total: 100, paid: 150 })).toBe(0);
  });
});

describe("nextInvoiceNo (INV-YYYYMMDD-####)", () => {
  const prefix = "INV-20261201-";
  it("starts at 0001 when empty", () => {
    expect(nextInvoiceNo(prefix, [])).toBe("INV-20261201-0001");
  });
  it("increments from the max existing", () => {
    expect(nextInvoiceNo(prefix, ["INV-20261201-0001", "INV-20261201-0007"])).toBe(
      "INV-20261201-0008"
    );
  });
  it("ignores numbers from other days", () => {
    expect(nextInvoiceNo(prefix, ["INV-20261130-0099", "INV-20261201-0002"])).toBe(
      "INV-20261201-0003"
    );
  });
  it("pads to 4 digits", () => {
    expect(nextInvoiceNo(prefix, ["INV-20261201-0009"])).toBe("INV-20261201-0010");
  });
});
