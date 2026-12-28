export const isDev = Boolean(import.meta.env.DEV)
export const isMockEnabled =
  isDev || import.meta.env.MODE === 'mock' || import.meta.env.VITE_USE_MOCK === '1'
