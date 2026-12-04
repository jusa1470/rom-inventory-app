/**
 * @typedef {Object} ProductPageMethods
 * @property {() => void} _load
 * @property {() => void} _openNew
 * @property {(product: any) => void} _openEdit
 * @property {(productId: string) => Promise<void>} _openDetail
 * @property {(product: any, search?: boolean) => Promise<void>} _openMatch
 * @property {(product: any) => Promise<void>} _delete
 * @property {Object} _opts
 * @property {any[]} _opts.categories
 * @property {any[]} _opts.product_type
 * @property {any[]} _opts.type
 * @property {(p: any, product: any, variants: any, ex: any, o?: any) => Promise<void>} _handleConflict
 */
export {};