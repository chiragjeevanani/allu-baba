import { api } from '../api/client'
import ListPage from '../components/ListPage'
import { RESOURCES } from '../config/resources'
import { useAuth } from '../hooks'

/** List, add, edit and delete for any resource set up in config/resources.js. */
export default function ResourcePage({ name, permission }) {
  const { can } = useAuth()
  const r = RESOURCES[name]
  const path = `/admin/${name}`
  const mayEdit = can(r.editPermission ?? permission)
  const titleOf = (row) => row.name ?? row.title ?? row.key ?? row.label ?? r.one

  const actions = (row) => [
    { label: 'Edit', dialog: { title: `Edit ${r.one}`, fields: r.fields, initial: row, submitLabel: 'Save', success: 'Saved', onSubmit: (body) => api.patch(`${path}/${row.id}`, body) } },
    name === 'news-sources' && row.feed_url && row.is_active && {
      label: 'Import', dialog: {
        title: `Import headlines from ${row.name}`, intro: 'New headlines and links are added as drafts. Article text is not copied.',
        submitLabel: 'Import', success: (result) => `${result.added} new drafts added`, onSubmit: () => api.post(`${path}/${row.id}/fetch`),
      },
    },
    !r.noDelete && {
      label: 'Delete', danger: true,
      dialog: { title: `Delete ${titleOf(row)}?`, intro: 'This cannot be undone, and related items may be deleted too. To hide it instead, edit it if it has a visibility option.', success: 'Deleted', onSubmit: () => api.del(`${path}/${row.id}`) },
    },
  ]

  return (
    <ListPage title={r.title} description={r.description} path={path} columns={r.columns} search={`Search ${r.title.toLowerCase()}`}
      emptyText={`No ${r.title.toLowerCase()} yet.`} actions={mayEdit ? actions : undefined}
      create={mayEdit ? () => ({ title: `Add ${r.one}`, fields: r.fields, submitLabel: 'Add', success: 'Added', onSubmit: (body) => api.post(path, body) }) : undefined} />
  )
}
