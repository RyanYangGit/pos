import type { RxJsonSchema } from 'rxdb'

export interface ProductDoc {
  id: string
  categoryId: string
  vendorId?: string | null
  name: string
  price: number
  stock: number | null
  barcode: string | null
  imageId?: string | null  // server picture id; bytes are fetched on demand, never stored here
  promoBuy?: number | null   // buy promoBuy, get promoFree free
  promoFree?: number | null
  soldCount?: number  // units sold since the server's ranking start date
  isActive: boolean
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export const productSchema: RxJsonSchema<ProductDoc> = {
  version: 1,
  primaryKey: 'id',
  type: 'object',
  properties: {
    id: { type: 'string', maxLength: 36 },
    categoryId: { type: 'string', maxLength: 36 },
    vendorId: { type: ['string', 'null'] },
    name: { type: 'string' },
    price: { type: 'number', multipleOf: 1, minimum: 0, maximum: 9999999 },
    stock: { type: ['number', 'null'] },
    barcode: { type: ['string', 'null'] },
    imageId: { type: ['string', 'null'] },
    promoBuy: { type: ['number', 'null'] },
    promoFree: { type: ['number', 'null'] },
    soldCount: { type: 'number' },
    isActive: { type: 'boolean' },
    sortOrder: { type: 'number', multipleOf: 1, minimum: 0, maximum: 10000 },
    createdAt: { type: 'number', multipleOf: 1, minimum: 0, maximum: 99999999999999 },
    updatedAt: { type: 'number', multipleOf: 1, minimum: 0, maximum: 99999999999999 },
  },
  required: ['id', 'categoryId', 'name', 'price', 'isActive', 'sortOrder', 'createdAt', 'updatedAt'],
  indexes: ['categoryId', 'sortOrder'],
}
