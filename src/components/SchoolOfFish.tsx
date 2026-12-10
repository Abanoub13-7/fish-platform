/**
 * The school of small fish that runs across the shop's own mark.
 *
 * It is a divider, not decoration for its own sake: the band sits where a plain rule
 * would, so the page changes section the way the logo changes line. The fish follow a
 * wave, biggest in the middle of the swell, and each one is drawn from the same two
 * shapes as the mark's fish (a body and a tail), so the page and the logo are the same
 * drawing at different sizes.
 */
interface SchoolOfFishProps {
  className?: string
  /** How many fish across the band. The mark uses a dense school; a divider can use fewer. */
  count?: number
  /** The band is 400 wide in its own units; a taller band gets a deeper swell. */
  height?: number
}

export default function SchoolOfFish({ className = '', count = 11, height = 54 }: SchoolOfFishProps) {
  const width = 400
  const step = width / count
  const fish = Array.from({ length: count }, (_, index) => {
    // one swell across the band, with a second small one so it never reads as a ruler
    const wave = Math.sin((index / count) * Math.PI * 2 - 0.6)
    const swell = Math.sin((index / count) * Math.PI * 4)
    const scale = 1.25 + 0.85 * Math.abs(wave) + 0.2 * swell
    return {
      key: index,
      x: index * step + step / 2,
      y: height / 2 + wave * (height * 0.26),
      scale,
      opacity: 0.55 + 0.45 * Math.abs(wave),
      // a school swims the same way; the tail is always on the left
      tilt: wave * 10,
    }
  })

  return (
    <svg
      viewBox={`0 0 ${400} ${height}`}
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {fish.map((one) => (
        <g key={one.key} transform={`translate(${one.x} ${one.y}) rotate(${one.tilt}) scale(${one.scale})`} opacity={one.opacity}>
          <ellipse cx="0" cy="0" rx="7" ry="2.7" fill="currentColor" />
          <path d="M-6.2 0 l-4.6 -3.4 v6.8 Z" fill="currentColor" />
        </g>
      ))}
    </svg>
  )
}
