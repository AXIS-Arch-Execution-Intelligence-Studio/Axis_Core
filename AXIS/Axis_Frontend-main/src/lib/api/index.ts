import type { AxisApi } from './contract'
import { CORE_URL } from './http'
import { httpApi } from './httpApi'
import { mockApi } from './mockApi'

/** Real Core backend when VITE_CORE_API_URL is set, the in-browser mock otherwise. */
export const usingMock = !CORE_URL || import.meta.env.VITE_API_MODE === 'mock'
export const api: AxisApi = usingMock ? mockApi : httpApi

export { ApiError } from './http'
export type { AxisApi } from './contract'
