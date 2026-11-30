import { useEffect, useRef, useState } from 'react'

// The website's versions of mobile/src/components/motion.js. Most motion is in CSS ("Motion" in styles/user.css);
// these are the parts that need JavaScript. All of them stay still when the browser asks for less motion.

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Springs in from smaller whenever trigger changes, such as a newly chosen reaction. Not on first render. */
export function Pop({ trigger, from = 0.4, children }) {
  const ref = useRef(null)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (reduced()) return
    ref.current?.animate([{ scale: from }, { scale: 1.12, offset: 0.6 }, { scale: 1 }], { duration: 450, easing: 'cubic-bezier(.3, 1.4, .5, 1)' })
  }, [trigger, from])
  return <span ref={ref} className="pop">{children}</span>
}

/** A number that counts up to its value, such as an AB coins balance. */
export function CountUp({ value }) {
  const [shown, setShown] = useState(() => (reduced() ? value : 0))
  useEffect(() => {
    if (reduced()) {
      const frame = requestAnimationFrame(() => setShown(value))
      return () => cancelAnimationFrame(frame)
    }
    const started = performance.now()
    let frame
    const step = (now) => {
      const t = Math.min(1, (now - started) / 700)
      setShown(Math.round(value * (1 - (1 - t) ** 3))) // eases out, like the app
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return shown
}
