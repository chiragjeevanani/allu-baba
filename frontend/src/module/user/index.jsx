import '@fontsource/noto-sans-devanagari/400.css'
import '@fontsource/noto-sans-devanagari/600.css'
import '@fontsource/noto-sans-devanagari/700.css'
import '@fontsource/noto-sans-telugu/400.css'
import '@fontsource/noto-sans-telugu/600.css'
import '@fontsource/noto-sans-telugu/700.css'
import '@fontsource/roboto/400.css'
import '@fontsource/roboto/600.css'
import '@fontsource/roboto/700.css'
import '@fontsource/roboto/800.css'
import { colors } from '@app/theme'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AppProvider from './context/AppProvider'
import UserRoutes from './routes/UserRoutes'
import './styles/user.css'

// The app's own colours, as CSS variables. For example, accentSoft becomes --accentSoft.
const theme = Object.fromEntries(Object.entries(colors).map(([name, value]) => [`--${name}`, value]))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Only connection and server problems are worth trying again. A refused request won't change.
      retry: (count, error) => count < 2 && (error.status === 0 || error.status >= 500),
    },
  },
})

export default function UserModule() {
  return (
    <div className="web" style={theme}>
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <UserRoutes />
        </AppProvider>
      </QueryClientProvider>
    </div>
  )
}
