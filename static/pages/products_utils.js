export const listText = (v) => (v ? String(v).split(",").join(", ") : "");

export const TO_LB = { pounds: 1, lb: 1, lbs: 1, ounces: 1 / 16, oz: 1 / 16,
    kilograms: 2.20462, kg: 2.20462, grams: 1 / 453.592, g: 1 / 453.592 };

export const toLb = (w, u) =>
    w == null ? null : +(w * (TO_LB[String(u || "").toLowerCase()] ?? 1)).toFixed(4);

export const slug = (x) => String(x || "").toLowerCase().replace(/&/g, " and ")
    .replace(/[^a-z0-9\s-]/g, "").replace(/[\s-]+/g, "-").replace(/^-|-$/g, "");

    export const handleTitle = (t, vendor) => {
    const m = String(t || "").match(/^(.*?)\s+-\s+(.+)$/);
    return m && slug(m[2]) === slug(vendor) ? m[1] : t;
};

export const makeHandle = (vendor, title, type) =>
    [vendor, handleTitle(title, vendor), type].map(slug).filter(Boolean).join("-");

export function setCategory(sel, name) {
    const n = String(name || "").split(" > ").pop();
    if (!sel || !n) return;
    if (![...sel.options].some((o) => o.value === n)) sel.add(new Option(n, n));
    sel.value = n;
  }
  
  /** pf(name) -> field element. Regenerates the handle from vendor/title/type. */
  export function updateHandle(pf, keepEmpty = false) {
    const h = pf("handle");
    if (!h) return;
    const v = makeHandle(pf("vendor")?.value || "", pf("title")?.value || "",
      pf("type")?.value || pf("product_type")?.value || "");
    if (v || keepEmpty) h.value = v;
  }