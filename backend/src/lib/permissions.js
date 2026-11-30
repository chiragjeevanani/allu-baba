// Roles are stored in the database. What each role may do is fixed here so it is reviewed as code.
export const EDITOR_SCOPES = ['news', 'movies', 'ott', 'discovery']

export function permissionsFor(roles) {
  const set = new Set()
  for (const { role, scopes } of roles) {
    if (role === 'super_admin') set.add('*')
    if (role === 'moderator') { set.add('reports'); set.add('content') }
    if (role === 'editor') scopes.filter((s) => EDITOR_SCOPES.includes(s)).forEach((s) => set.add(s))
  }
  if (set.size) set.add('dashboard')
  return set
}

export const can = (user, permission) => Boolean(user) && (user.permissions.has('*') || user.permissions.has(permission))
