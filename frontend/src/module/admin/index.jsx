import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AuthProvider from './context/AuthProvider'
import ToastProvider from './context/ToastProvider'
import AdminRoutes from './routes/AdminRoutes'
import './styles/fonts.css'
import './styles/admin.css'

const queryClient = new QueryClient({
  defaultOptions: {
    // Only connection and server problems are worth trying again. A refused request won't change.
    queries: { staleTime: 10_000, retry: (count, error) => count < 2 && (error.status === 0 || error.status >= 500) },
  },
})

export default function AdminModule() {
  return (
    <div className="admin">
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <AdminRoutes />
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>
    </div>
  )
}
