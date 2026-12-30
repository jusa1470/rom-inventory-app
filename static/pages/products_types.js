/**
 * @typedef {Object} ProductPageMethods
 * @property {() => Promise<void>} _load
* @property {() => Promise<void>} _openNew
* @property {(page?: number) => Promise<any>} _openDefaults
 * @property {(productId: string) => Promise<void>} _openDetail
 * @property {(product: any) => Promise<void>} _openEdit
 * @property {(product: any, search?: boolean) => Promise<void>} _openMatch
 * @property {(product: any) => Promise<void>} _delete
 * @property {() => void} _openCondition
 * @property {() => void} _openUpc
 * @property {() => void} _openManual
 * @property {Object} _opts
 * @property {any[]} _opts.categories
 * @property {any[]} _opts.product_type
 * @property {any[]} _opts.type
 * @property {(p: any, product: any, variants: any, ex: any, o?: any) => Promise<void>} _handleConflict
 * @property {(ctx: any, btn: HTMLElement) => Promise<void>} _saveEdit
 * @property {(ctx: any, c: any, row: HTMLElement) => Promise<void>} _choose
 * @property {(ctx: any, row: HTMLElement) => Promise<void>} _autofill
 * @property {(p: any, product: any, variants: any) => Promise<void>} _saveNewHandle
 * @property {(p: any, product: any, variants: any, ex: any, back: () => void) => void} _openMerge
 */
export {};