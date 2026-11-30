import { useCallback, useRef, useState } from 'react'
import { ToastContext } from './contexts'

export default function ToastProvider({ children }) {
  const [toast, setToast] = useState(null)
  const timer = useRef(null)
  const show = useCallback((message, kind = 'success') => {
    clearTimeout(timer.current)
    setToast({ message, kind })
    timer.current = setTimeout(() => setToast(null), kind === 'error' ? 8000 : 4000)
  }, [])
  return (
    <ToastContext value={show}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div className={`toast toast-${toast.kind}`}>{toast.message}</div>}
      </div>
    </ToastContext>
  )
}
