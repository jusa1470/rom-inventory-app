import { makeHandle, setCategory, updateHandle } from './products_utils.js';

export function bindRules(body, cats, isNew) {
  const pf2 = (n) =>
    /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null} */ (
      body.querySelector(`#edit-product [name="${n}"]`)
    );
  
  const hf = pf2("handle");
  const note = document.createElement("div");
  note.className = "muted";
  note.style.display = "none";
  note.textContent = "Handle will change — old product URL will break";
  
  if (hf) {
    hf.parentNode?.appendChild(note);
  
    const updNote = () => {
      note.style.display =
        !isNew && hf.value.trim() !== hf.dataset.orig ? "" : "none";
    };
  
    hf.addEventListener("input", updNote);
  
    ["vendor", "title", "type", "product_type"].forEach((n) => {
      pf2(n)?.addEventListener("input", () => {
        updateHandle(pf2, true);
        updNote();
      });
    });
  }

  const applyOpts = () => {
    const type = pf2("type");
    const title = pf2("title");
    const tags = pf2("tags");
    const genres = pf2("genres");
  
    const c = cats.find((x) => x.name === type?.value);
    const used =
      /- u$/i.test(title?.value.trim() || "") ||
      (tags?.value.toLowerCase().includes("used") ?? false);
  
    const show = !used && (!type?.value || !!(c && c.media));
    const gm = !type?.value || !!(c && c.media);
  
    const g = /** @type {HTMLElement | null} */ (
      genres?.closest(".input-group")
    );
    if (g) g.style.display = gm ? "" : "none";
  
    body.querySelectorAll("[data-opt]").forEach((x) => {
      /** @type {HTMLElement} */ (x).style.display = show ? "" : "none";
    });
  
    const addv = body.querySelector("#addv");
    if (addv) /** @type {HTMLElement} */ (addv).style.display = show ? "" : "none";
  
    const vl = body.querySelector("#vhead .vlabel");
    if (vl) /** @type {HTMLElement} */ (vl).style.display = show ? "" : "none";
  };
  
  pf2("type")?.addEventListener("change", () => {
    const type = pf2("type");
    const c = cats.find((x) => x.name === type?.value);
  
    if (c) {
      const productType = pf2("product_type");
      const category = /** @type {HTMLSelectElement | null} */ (pf2("category"));
  
      if (productType) {
        const used = /- u$/i.test(pf2("title")?.value.trim() || "") ||
          (pf2("tags")?.value.toLowerCase().includes("used") ?? false);
        productType.value = used && c.media ? "Used" : c.product_type;
        productType.dispatchEvent(new Event("input"));
      }
  
      setCategory(category, c.category);
    }
  
    applyOpts();
  });
  
  pf2("tags")?.addEventListener("input", applyOpts);
  pf2("title")?.addEventListener("input", applyOpts);
  body.querySelector("#addv")?.addEventListener("click", applyOpts);
  
  applyOpts();
  
  const category = /** @type {HTMLSelectElement | null} */ (pf2("category"));
  
    if (category && !category.value) {
      const type = pf2("type");
      const productType = pf2("product_type");
    
      const c = cats.find((x) =>
        (type?.value && x.name === type.value) ||
        (productType?.value && x.product_type === productType.value)
      );
    
      if (c) setCategory(category, c.category);
    }
  return applyOpts;
}