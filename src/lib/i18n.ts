// Minimal UI i18n — Bangla (bn) + English (en).
//
// Scope per the roadmap: receipts first, full UI later. The dictionary covers
// the receipt surface (and a few shared labels) so printed receipts can be in
// Bangla. Add keys here as more surfaces are translated.

export type Lang = "en" | "bn";

export const LANGS: { code: Lang; label: string; native: string }[] = [
  { code: "en", label: "English", native: "English" },
  { code: "bn", label: "Bangla", native: "বাংলা" },
];

type Dict = Record<string, string>;

// Bengali uses a distinct digit set in formal print; we keep Latin digits for
// money/quantity alignment with fmtMoney/fmtQty and translate only the labels.
const bn: Dict = {
  // Receipt
  invoice: "ইনভয়েস",
  subtotal: "উপমোট",
  discount: "ছাড়",
  tax: "কর",
  total: "মোট",
  paid: "পরিশোধিত",
  change: "ফেরত",
  due: "বাকি",
  balance: "ব্যালেন্স",
  note: "নোট",
  poweredBy: "চালু করেছে",
  receipt: "রসিদ",
  thankYou: "ধন্যবাদ",
  // Payment methods
  cash: "নগদ",
  card: "কার্ড",
  mobile: "মোবাইল",
  bank: "ব্যাংক",
  // Shared
  print: "প্রিন্ট",
  close: "বন্ধ",
  language: "ভাষা",
  products: "পণ্য",
  qty: "পরিমাণ",
  price: "দাম",
  stock: "স্টক",
  customer: "ক্রেতা",
  supplier: "সরবরাহকারী",
  date: "তারিখ",
  time: "সময়",
};

const en: Dict = {
  invoice: "Invoice",
  subtotal: "Subtotal",
  discount: "Discount",
  tax: "Tax",
  total: "Total",
  paid: "Paid",
  change: "Change",
  due: "Due",
  balance: "Balance",
  note: "Note",
  poweredBy: "Powered by",
  receipt: "Receipt",
  thankYou: "Thank you",
  cash: "Cash",
  card: "Card",
  mobile: "Mobile",
  bank: "Bank",
  print: "Print",
  close: "Close",
  language: "Language",
  products: "Products",
  qty: "Qty",
  price: "Price",
  stock: "Stock",
  customer: "Customer",
  supplier: "Supplier",
  date: "Date",
  time: "Time",
};

const DICTS: Record<Lang, Dict> = { en, bn };

/** Translate `key` for `lang`, falling back to English then the key itself. */
export function t(lang: Lang, key: string): string {
  return DICTS[lang]?.[key] ?? en[key] ?? key;
}
