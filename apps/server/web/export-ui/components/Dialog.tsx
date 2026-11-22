import { useLayoutEffect, useRef, type ReactNode } from 'react'

type Props = { title: string; onClose: () => void; wide?: boolean; children: ReactNode }

export function Dialog({ title, onClose, wide, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} className={`dialog is-form ${wide ? 'is-wide' : ''}`} aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <h2>{title}</h2>
      {children}
    </dialog>
  )
}
