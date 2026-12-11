import { Fmt, esc, truncCell } from '../util.js';

export function orderView(o, item, d) {
  const total = o.items.reduce((n, i) => n + (i.quantity || 0) * (i.price || 0), 0);
  return `...`;  // move template unchanged; this.item -> item
}