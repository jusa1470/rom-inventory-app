import { API } from '../api.js';
import { withConflicts } from '../components/conflicts.js';
import { Modal } from '../components/modal.js';
import { pushEach, pushToast } from '../components/push.js';
import { Toast } from '../components/toast.js';
import { esc, truncCell } from '../util.js';

async function openChanges() {
  try {
      const { items } = await API.get("/api/artists/changes");
      if (!items.length) return Toast.info("Nothing to change");
      const body = document.createElement("div");
      body.innerHTML = `<div class="table-wrap modal-fit"><table class="variants-table">
        <thead><tr><th><input type="checkbox" id="rv-all" checked></th><th>Title</th><th>Current</th><th>New</th></tr></thead>
          <tbody>${items
            .map(
              (r) => `<tr>
            <td><input type="checkbox" data-id="${esc(r.product_id)}" checked></td>
            <td>${esc(r.title)}</td><td>${esc(r.vendor)}</td><td>${esc(r.new_vendor)}</td></tr>`,
            )
            .join("")}
          </tbody></table></div>`;
      body.querySelector("#rv-all").addEventListener("change", (e) =>
        body.querySelectorAll("[data-id]").forEach((c) => {
          /** @type {HTMLInputElement} */ (c).checked = /** @type {HTMLInputElement} */ (e.target).checked;
        }),
      );
      Modal.open({
        title: "Review artist changes",
        body,
        width: "96vw",
        buttons: [
          { label: 'Apply to Shopify', cls: 'btn-primary', onClick: async btn => {
            const ids = [...body.querySelectorAll('[data-id]:checked')].map(c => /** @type {HTMLButtonElement} */ (c).dataset.id);
            if (!ids.length) return;
            const { results, errors, dry } = await pushEach(btn, ids,
              (id, resolutions) => API.post('/api/artists/apply?sync=false', { product_ids: [id], resolutions }));
            const updated = results.reduce((n, r) => n + r.updated, 0);
            Modal.close();
            pushToast({ errors, dry }, `Updated ${updated} products`);
          } },
            { label: 'Cancel', onClick: Modal.close },
        ],
      });
    } catch (e) {
      Toast.error(e.message);
    };
}

async function openMismatches(onChange) {
    let items;
    try { ({ items } = await API.get('/api/artists/mismatches')); }
    catch (e) { return Toast.error(e.message); }
    if (!items.length) return Toast.info('No mismatches');
    const body = document.createElement('div');
    body.innerHTML = `
      <label class="check-row" style="margin:0 0 10px"><input type="checkbox" id="mm-show"><span>Show ignored</span></label>
      <div class="table-wrap list-box" id="mm-list"><table class="variants-table">
        <thead><tr><th>Example</th><th>Shopify</th><th>WebAMI</th><th></th></tr></thead>
        <tbody id="mm-body"></tbody></table></div>`;
    const tb = body.querySelector('#mm-body');
    const q = r => `vendor=${encodeURIComponent(r.vendor)}&artist=${encodeURIComponent(r.artist)}`;
    const rows = () => {
      const show = /** @type {HTMLInputElement} */ (body.querySelector('#mm-show')).checked;
      const list = items.filter(r => show || !r.ignored);
      tb.innerHTML = list.length ? list.map(r => `<tr>
        <td>${truncCell(r.title)}</td><td>${esc(r.vendor)}</td><td>${esc(r.artist)}</td>
        <td><button class="btn btn-ghost btn-sm" data-s="${items.indexOf(r)}">Use Shopify</button>
          <button class="btn btn-ghost btn-sm" data-w="${items.indexOf(r)}">Use WebAMI</button>
          <button class="btn btn-ghost btn-sm" data-e="${items.indexOf(r)}">Edit…</button>
          <button class="btn btn-ghost btn-sm" data-i="${items.indexOf(r)}">${r.ignored ? 'Unignore' : 'Ignore'}</button></td></tr>`).join('')
        : '<tr><td colspan="4" class="empty-cell">Nothing to show</td></tr>';
    };
    const add = async (i, alias, canonical) => {
      try {
        if (!await withConflicts(resolutions => API.post('/api/artists', { alias, canonical, resolutions }))) return;
        items.splice(i, 1);
        rows();
        onChange();
      } catch (e) { Toast.error(e.message); }
    };
    tb.addEventListener('click', async ev => {
      const b = /** @type {HTMLButtonElement} */ (ev.target).closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.s != null) { const r = items[+d.s]; return add(+d.s, r.artist, r.vendor); }
      if (d.w != null) { const r = items[+d.w]; return add(+d.w, r.vendor, r.artist); }
      if (d.i != null) {
        const r = items[+d.i];
        try {
          if (r.ignored) await API.delete(`/api/artists/mismatches/ignore?${q(r)}`);
          else await API.post(`/api/artists/mismatches/ignore?${q(r)}`);
          r.ignored = !r.ignored;
          rows();
        } catch (e) { Toast.error(e.message); }
        return;
      }
      if (d.e != null) {
        const i = +d.e, r = items[i], tr = b.closest('tr');
        tr.innerHTML = `<td>${truncCell(r.title)}</td>
          <td><input class="input" name="ea" value="${esc(r.artist)}" style="height:28px"></td>
          <td><input class="input" name="ec" value="${esc(r.vendor)}" style="height:28px"></td>
          <td><button class="btn btn-primary btn-sm" data-ok>Save</button>
              <button class="btn btn-ghost btn-sm" data-no>Cancel</button></td>`;
        const save = () => add(i, /** @type {HTMLInputElement} */ (tr.querySelector('[name=ea]')).value, 
              /** @type {HTMLInputElement} */ (tr.querySelector('[name=ec]')).value);
        tr.querySelector('[data-ok]').addEventListener('click', save);
        tr.querySelector('[name=ec]').addEventListener('keydown', e => {
          if (/** @type {KeyboardEvent} */ (e).key === 'Enter') { /** @type {KeyboardEvent} */ (e).preventDefault(); save(); }
        });
        tr.querySelector('[data-no]').addEventListener('click', rows);
      }
    });
    body.querySelector('#mm-show').addEventListener('change', rows);
    rows();
    Modal.open({ title: 'Artist mismatches', body, width: '96vw',
      buttons: [{ label: 'Close', onClick: Modal.close }] });
}

export function mountArtistCard(body) {
    const card = document.createElement("div");
    card.className = "card";
    body.appendChild(card);
    const draw = async () => {
      let items = [];
      const wasExp = card.querySelector("#art-list")?.classList.contains("expanded");
      const scroll = card.querySelector("#art-list")?.scrollTop || 0;
      try {
        ({ items } = await API.get("/api/artists"));
      } catch (e) {
        Toast.error(e.message);
      }
      card.innerHTML = `
      <div class="section-label" style="margin-top:0">Normalized artists
      <button type="button" class="btn btn-ghost btn-sm" id="art-apply" style="margin-left:12px">Review existing</button>
      <button type="button" class="btn btn-ghost btn-sm" id="art-mm">Find mismatches</button>
      <button type="button" class="btn btn-ghost btn-sm" id="art-exp" style="float:right">Expand</button></div>
      <div class="scope-add" style="margin:0 0 12px">
          <input class="input" name="alias" placeholder="Variant (e.g. Beatles)">
          <input class="input" name="canonical" placeholder="Use instead (e.g. The Beatles)">
          <button type="button" class="btn btn-primary" id="art-add">Add</button>
        </div>
        <div class="table-wrap list-box sm" id="art-list"><table><thead><tr><th>Variant</th><th>Normalized</th><th></th></tr></thead>
          <tbody>${
            items.length
              ? items
                  .map(
                    (a) => `
            <tr><td>${esc(a.alias)}</td><td>${esc(a.canonical)}</td>
            <td><button class="btn btn-ghost btn-sm" data-rm="${esc(a.alias)}">Remove</button></td></tr>`,
                  )
                  .join("")
              : '<tr><td colspan="3" class="empty-cell">None</td></tr>'
          }</tbody></table></div>`;
      const add = async () => {
        try {
          if (!await withConflicts(resolutions => API.post("/api/artists", { 
            alias: /** @type {HTMLInputElement} */ (card.querySelector("[name=alias]")).value,
            canonical: /** @type {HTMLInputElement} */ (card.querySelector("[name=canonical]")).value,
            resolutions
          }))) return;
          draw();
        } catch (e) {
          Toast.error(e.message);
        }
      };
      card.querySelector("#art-add").addEventListener("click", add);
      card.querySelector("#art-exp").addEventListener("click", (e) => {
        const on = card.querySelector("#art-list").classList.toggle("expanded");
        /** @type {HTMLButtonElement} */ (e.target).textContent = on ? "Collapse" : "Expand";
      });
      if (wasExp) {
        const l = card.querySelector("#art-list");
        l.classList.add("expanded");
        l.scrollTop = scroll;
        card.querySelector("#art-exp").textContent = "Collapse";
      } else if (scroll) card.querySelector("#art-list").scrollTop = scroll;
      card
        .querySelector("[name=canonical]")
        .addEventListener("keydown", (e) => {
          if (/** @type {KeyboardEvent} */ (e).key === "Enter") {
            e.preventDefault();
            add();
          }
        });
        card.querySelector("#art-apply").addEventListener("click", openChanges);
        card.querySelector("#art-mm").addEventListener("click", () => openMismatches(draw));
      card.querySelectorAll("[data-rm]").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            await API.delete(
              `/api/artists?alias=${encodeURIComponent(/** @type {HTMLButtonElement} */ (b).dataset.rm)}`,
            );
            draw();
          } catch (e) {
            Toast.error(e.message);
          }
        }),
      );
    };
    draw();
  }