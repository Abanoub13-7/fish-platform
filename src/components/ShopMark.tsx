/**
 * A shop's mark, circular wherever it appears.
 *
 * The logo itself is never cropped: it sits inside a white disc with a little air around it,
 * so a wide wordmark and a square badge both read whole, and nothing is left inside a square
 * box. One component for every place the logo shows, so the menu header, the driver page, the
 * console and the platform list cannot drift apart.
 *
 * The disc is white on purpose: most shop logos are cut for a light background, and a white
 * disc is the only backing that reads the same on the blue brand bar, on the console's dark
 * panel and on a paper page.
 */
export default function ShopMark({
  src,
  name,
  size,
  className = '',
  initialClassName = 'text-[15px]',
}: {
  src?: string | null
  /** Used for the alt text and for the initial shown when the shop has no logo. */
  name: string
  /** Tailwind size classes, e.g. 'h-10 w-10 sm:h-11 sm:w-11'. */
  size: string
  className?: string
  /** Size of the letter shown when the shop has no logo, matched to the disc. */
  initialClassName?: string
}) {
  const initial = (name || '').trim().slice(0, 1)
  return (
    <span
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-white shadow-sm ring-1 ring-black/5 ${size} ${className}`}
    >
      {src ? (
        <img
          src={src}
          alt={name}
          className="h-full w-full rounded-full object-contain p-[7%]"
          decoding="async"
        />
      ) : (
        <span aria-hidden="true" className={`font-display font-extrabold leading-none text-c-success ${initialClassName}`}>
          {initial}
        </span>
      )}
    </span>
  )
}
