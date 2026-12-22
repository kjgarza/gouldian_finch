import { APP } from './config/app'

export type Route = '#/' | '#/review' | '#/berlin' | '#/memory' | '#/exam' | '#/browse' | '#/stats' | '#/about'

export interface RouteConfig {
  label?: string
  title: string
  showNav: boolean
  mainClassName?: string
}

export const ROUTE_CONFIG: Record<Route, RouteConfig> = {
  '#/': {
    label: 'Home',
    title: `${APP.name} - ${APP.tagline}`,
    showNav: true,
  },
  '#/review': {
    label: 'Review',
    title: `Review Session - ${APP.name}`,
    showNav: false,
    mainClassName: 'main-immersive',
  },
  '#/berlin': {
    label: 'Berlin',
    title: `Berlin State Questions - ${APP.name}`,
    showNav: false,
    mainClassName: 'main-immersive',
  },
  '#/memory': {
    label: 'Terms',
    title: `Term Memory - ${APP.name}`,
    showNav: true,
  },
  '#/exam': {
    label: 'Exam',
    title: `Practice Exam - ${APP.name}`,
    showNav: false,
    mainClassName: 'main-immersive',
  },
  '#/browse': {
    label: 'Catalogue',
    title: `Browse Questions - ${APP.name}`,
    showNav: true,
  },
  '#/stats': {
    label: 'Stats',
    title: `Statistics - ${APP.name}`,
    showNav: true,
  },
  // No label: reached from the home header, not the tab bar.
  '#/about': {
    title: `About - ${APP.name}`,
    showNav: true,
  },
}

export function navigate(to: Route, query?: Record<string, string>) {
  const target = query ? `${to}?${new URLSearchParams(query)}` : to
  if (location.hash !== target) location.hash = target
}

/** Query part of the current hash: `#/review?topic=politik` → topic=politik. */
export function routeQuery(): URLSearchParams {
  const hash = location.hash
  const at = hash.indexOf('?')
  return new URLSearchParams(at >= 0 ? hash.slice(at + 1) : '')
}

const listeners: Array<(route: Route) => void> = []

export function onRouteChange(fn: (route: Route) => void) { 
  listeners.push(fn) 
}

export function startRouter() {
  const handler = () => {
    // The query rides along (routeQuery reads it); only the path picks a view.
    const path = (location.hash || '#/').split('?')[0]
    const h = (path in ROUTE_CONFIG ? path : '#/') as Route
    listeners.forEach(l => l(h))
  }
  addEventListener('hashchange', handler)
  handler()
}
