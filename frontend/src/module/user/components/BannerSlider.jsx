import { useEffect, useRef, useState } from 'react'
import { useApp } from '../context/appContext'
import { Press, Txt } from './ui'

/**
 * Pictures from the admin panel (Banners) for one place, such as 'clubs' or 'tickets'. They slide by on their
 * own; a picture with a link opens it. Shows nothing when there are none.
 * Matches mobile/src/components/BannerSlider.js.
 */
export default function BannerSlider({ placement, className = '' }) {
  const { banners, pick, t } = useApp()
  const slides = banners.filter((b) => b.placement === placement && b.image_url)
  const [index, setIndex] = useState(0)
  const track = useRef(null)
  useEffect(() => {
    if (slides.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
    const timer = setTimeout(() => {
      const next = (index + 1) % slides.length
      track.current?.scrollTo({ left: next * track.current.clientWidth, behavior: 'smooth' })
      setIndex(next)
    }, 4500)
    return () => clearTimeout(timer)
  }, [index, slides.length])
  if (!slides.length) return null
  const current = slides[index] ?? slides[0]
  return (
    <div className={`banner-slider ${className}`}>
      <div className="banner-slider-track" ref={track}
        onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {slides.map((b, i) => {
          const label = `${pick(b, 'title')}. ${t('home.banner', { n: i + 1, total: slides.length })}`
          const img = <img src={b.image_url} alt={label} />
          return b.link_url
            ? <Press key={b.id} href={b.link_url} label={label} className="banner-slide">{img}</Press>
            : <div key={b.id} className="banner-slide">{img}</div>
        })}
      </div>
      <div className="banner-slider-foot">
        <span className="banner-slider-title"><Txt className="banner-slider-text" color="cream" lines={1}>{pick(current, 'title')}</Txt></span>
        {slides.length > 1 && <span className="banner-slider-dots">{slides.map((b, i) => <span key={b.id} className={i === index ? 'on' : ''} />)}</span>}
      </div>
    </div>
  )
}
