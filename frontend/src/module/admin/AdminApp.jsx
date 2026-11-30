import { BrowserRouter, Route, Routes } from 'react-router-dom'
import AdminModule from '.'

export default function AdminApp() {
  return (
    <BrowserRouter>
      <title>ALLU BABA Admin</title>
      <meta name="robots" content="noindex" />
      <Routes>
        <Route path="/admin/*" element={<AdminModule />} />
      </Routes>
    </BrowserRouter>
  )
}
