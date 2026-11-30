import { lazy, Suspense } from 'react'

// Each part of the product has its own folder in src/module. Only the one being visited is downloaded,
// so members never download the admin panel, and the two sets of styles never mix.
const AdminApp = lazy(() => import('./module/admin/AdminApp'))
const UserModule = lazy(() => import('./module/user'))

const isAdmin = /^\/admin(\/|$)/.test(window.location.pathname)

export default function App() {
  return <Suspense fallback={null}>{isAdmin ? <AdminApp /> : <UserModule />}</Suspense>
}
