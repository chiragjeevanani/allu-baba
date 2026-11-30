import { dialogs } from '@app/lib/alert'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Press, Txt } from './ui'

function Dialog({ dialog }) {
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    if (!element.open) element.showModal()
    return () => element.close()
  }, [])
  const press = (button) => {
    dialogs.close()
    button?.onPress?.()
  }
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); press(null) }}>
      <div className="dialog-card">
        <Txt kind="heading" as="h2" id="dialog-title">{dialog.title}</Txt>
        {dialog.message ? <Txt>{dialog.message}</Txt> : null}
        <div className="dialog-buttons">
          {dialog.buttons.map((button) => (
            <Press key={button.text} className="dialog-button" onClick={() => press(button)}>
              <Txt kind="label" color={button.style === 'destructive' ? 'bad' : 'accent'}>{button.text}</Txt>
            </Press>
          ))}
        </div>
      </div>
    </dialog>
  )
}

/** Shows pop-ups from the app's lib/alert.js. Matches DialogHost.js in the app, so change both together. */
export default function DialogHost() {
  const dialog = useSyncExternalStore(dialogs.subscribe, dialogs.current)
  return dialog && <Dialog key={`${dialog.title}:${dialog.buttons.length}`} dialog={dialog} />
}
