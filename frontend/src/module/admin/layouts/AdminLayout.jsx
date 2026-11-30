import { LogOut, Menu, X } from 'lucide-react'
import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { SECTIONS } from '../config/navigation'
import { useAuth, useToast } from '../hooks'
import { label } from '../utils/format'

const to = (path) => (path ? `/admin/${path}` : '/admin')

export default function AdminLayout() {
  const { user, can, signOut } = useAuth()
  const toast = useToast()
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)

  const sections = SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => can(i.permission)) })).filter((s) => s.items.length)
  const current = pathname.split('/')[2] ?? ''
  const section = sections.find((s) => s.items.some((i) => i.path === current))

  return (
    <div className="shell">
      <a className="skip" href="#content">Skip to content</a>
      <header className="topbar">
        <button className="icon-button" aria-expanded={menuOpen} aria-controls="menu" aria-label={menuOpen ? 'Close menu' : 'Open menu'} onClick={() => setMenuOpen(!menuOpen)}>
          {menuOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
        <span className="brand">ALLU BABA</span>
      </header>
      <aside id="menu" className={`sidebar${menuOpen ? ' is-open' : ''}`}>
        <span className="brand">ALLU BABA</span>
        <nav aria-label="Main">
          {sections.map((s) => (
            <NavLink key={s.title} to={to(s.items[0].path)} end onClick={() => setMenuOpen(false)} className={() => (s === section ? 'active' : undefined)} aria-current={s === section ? 'page' : undefined}>
              <s.icon size={19} aria-hidden="true" />{s.title}
            </NavLink>
          ))}
        </nav>
        <div className="account">
          <div><strong>{user.display_name}</strong><small>{user.roles.map((r) => label(r.role)).join(', ')}</small></div>
          <button className="icon-button" aria-label="Sign out" title="Sign out" onClick={() => signOut().catch((e) => toast(e.message, 'error'))}><LogOut size={19} /></button>
        </div>
      </aside>
      <main id="content" tabIndex={-1}>
        {section && section.items.length > 1 && (
          <nav className="tabs" aria-label={section.title}>
            {section.items.map((i) => <NavLink key={i.path} to={to(i.path)}>{i.label}</NavLink>)}
          </nav>
        )}
        {/* A new key for each page stops search text and open rows carrying over. */}
        <Outlet key={pathname} />
      </main>
    </div>
  )
}
