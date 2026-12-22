const prefix = import.meta.env.BASE_URL.replace(/\/$/, '')

export const studioPath = (path: string) => `${prefix}${path}`
export const currentPage = () => location.pathname.slice(prefix.length) || '/'
