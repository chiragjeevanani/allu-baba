import instagramIcon from '@app/assets/brands/instagram.png'
import youtubeIcon from '@app/assets/brands/youtube.png'
import { useApp } from '../context/appContext'
import { Icon, Press, Spinner, Txt } from './ui'

// The black and gold look from the client's designs. Matches mobile/src/components/brand.js.

/**
 * "Allu Baba" in gold script, with a crown, as in the client's designs. When an admin uploads a logo
 * (Banners, "App logo"), that picture is shown instead.
 */
export function Logo({ size = 40, tagline }) {
  const { banners } = useApp()
  const custom = banners.find((b) => b.placement === 'logo' && b.image_url)
  if (custom) return <img className="logo-image" src={custom.image_url} alt="Allu Baba" style={{ width: size * 3.4, height: size * (tagline ? 2.6 : 2.2) }} />
  return (
    <div className="logo" role="img" aria-label="Allu Baba">
      <Icon name="crown" size={size * 0.62} color="accent" />
      <span className="script" style={{ fontSize: size, lineHeight: `${size * 1.15}px` }}>Allu</span>
      <span className="script logo-second" style={{ fontSize: size, lineHeight: `${size * 1.15}px`, marginLeft: size * 0.7 }}>Baba</span>
      {tagline ? <span className="script logo-tagline" style={{ fontSize: size * 0.3 }}>{tagline}</span> : null}
    </div>
  )
}

/** The official YouTube and Instagram app icons, for links to those apps. Matches BrandIcon in the app. */
const BRAND_ICONS = { youtube: youtubeIcon, instagram: instagramIcon }
export const BrandIcon = ({ name, size = 28, round }) => (
  <img src={BRAND_ICONS[name]} alt="" width={size} height={size} className="brand-icon" style={{ borderRadius: round ? size / 2 : size * 0.23 }} />
)

/** Gold script for short lines such as "Be a part of Allu Baba!". */
export const Script = ({ children, size = 20, className = '' }) => (
  <span className={`script ${className}`} style={{ fontSize: size, lineHeight: `${size * 1.3}px` }}>{children}</span>
)

/** The gold seal next to the names of verified fans. */
export const Verified = ({ size = 16, label }) => (
  <span className="seal" role="img" aria-label={label} style={{ width: size, height: size }}>
    <Icon name="check" size={size * 0.68} color="onAccent" />
  </span>
)

/** A small rounded button, such as Follow, Join or Following. on fills it with gold. */
export function Pill({ title, icon, on, busy, label, small, className = '', ...props }) {
  return (
    <Press {...props} disabled={busy} aria-busy={busy || undefined} label={label} className={`pill-button${on ? ' pill-on' : ''} ${className}`}>
      {busy ? <Spinner /> : (
        <>
          {icon && <Icon name={icon} size={14} />}
          <Txt kind="small" lines={1} className={`pill-text${small ? ' pill-small' : ''}`}>{title}</Txt>
        </>
      )}
    </Press>
  )
}

/** A dark card with a thin gold edge and a soft gold glow. */
export const GoldCard = ({ className = '', children, ...props }) => <div {...props} className={`gold-card ${className}`}>{children}</div>
