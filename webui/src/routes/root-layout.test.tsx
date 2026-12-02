import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { RootLayout } from './root-layout'

const fixture = vi.hoisted(() => ({ pathname: '', desktop: false }))
vi.mock('@tanstack/react-router', async (original) => ({
  ...await original<typeof import('@tanstack/react-router')>(),
  useRouterState: ({ select }: { select: (state: { location: typeof fixture }) => string }) =>
    select({ location: fixture }),
  Outlet: () => 'board outlet',
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))
vi.mock('@/features/signin/hooks/auth', () => ({
  useAuth: () => { throw new Error('legacy auth mounted') },
}))
vi.mock('@/components/theme-provider', () => ({ ThemeProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/features/board/style-provider', () => ({ StyleDefaultsProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }))
vi.mock('@/components/sidebar/app-sidebar', () => ({ AppSidebar: () => null }))
vi.mock('@/components/sidebar/sidebar-label', () => ({ SidebarLabel: () => null }))
vi.mock('@/platform', () => ({ isTauri: () => fixture.desktop }))
vi.mock('@/features/desktop/desktop-chrome', () => ({
  DesktopBrand: () => <span>desktop brand</span>,
  WindowControls: () => <span>window controls</span>,
}))

afterEach(() => {
  vi.unstubAllEnvs()
  fixture.desktop = false
})

it.each(['/signin', '/signup', '/share/join/example', '/boards', '/boards/', '/boards/example', '/boards/example/sheets/1', '/jazz-signin', '/jazz-signin/', '/jazz-invite/example', '/settings', '/settings/', '/', '/local', '/local/', '/local/example', '/local/example/sheets/1'])(
  'renders %s without initializing legacy auth in Jazz mode', (pathname) => {
    vi.stubEnv('VITE_DIM0_JAZZ_CANVAS', '1')
    fixture.pathname = pathname
    expect(renderToStaticMarkup(<RootLayout />)).toContain('board outlet')
  },
)

it.each([['1', '/local-archive'], ['1', '/boards-archive'], ['0', '/boards/example']])(
  'preserves the legacy root for flag %s and path %s', (flag, pathname) => {
    vi.stubEnv('VITE_DIM0_JAZZ_CANVAS', flag)
    fixture.pathname = pathname
    expect(() => renderToStaticMarkup(<RootLayout />)).toThrow('legacy auth mounted')
  },
)

it.each(['/','/local','/local/example','/boards','/boards/example','/settings','/signin'])(
  'renders desktop chrome and the Jazz outlet on %s without legacy auth', (pathname) => {
    vi.stubEnv('VITE_DIM0_JAZZ_CANVAS', '1')
    fixture.pathname = pathname
    fixture.desktop = true
    const markup = renderToStaticMarkup(<RootLayout />)
    expect(markup).toContain('data-tauri-drag-region')
    expect(markup).toContain('desktop brand')
    expect(markup).toContain('window controls')
    expect(markup).toContain('board outlet')
    expect(markup).not.toContain('legacy auth')
  },
)
