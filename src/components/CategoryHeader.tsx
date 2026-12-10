import type { Category } from '../types/menu'
import { getCategoryVisual } from '../data/categoryVisuals'
import { categoryPhoto, categoryPhotoSmall } from '../data/categoryPhotos'
import { useLanguage } from '../lib/language'

/**
 * A category opens with its own name and dish count, then its photo.
 *
 * The name comes first so the photo cannot be read as the tail of the section above
 * it: a customer scrolling past the last soup sees "الصواني" and only then the platter.
 * The photo is the appetite and the name is the label, so they never share a pixel:
 * nothing is written over the food. A category with no photo keeps the compact blue
 * band, which still reads as a section break while it waits for its picture.
 */
export default function CategoryHeader({ category, priority = false }: { category: Category; priority?: boolean }) {
  const { t, pick } = useLanguage()
  const visual = getCategoryVisual(category.id)
  const Icon = visual.icon
  const photo = category.imageUrl ?? categoryPhoto(category.id)
  const small = categoryPhotoSmall(category.id)
  const count = (category.products?.length ?? 0)
    + (category.subcategories?.reduce((total, sub) => total + sub.products.length, 0) ?? 0)
  const name = pick(category.nameEn, category.name)

  if (!photo) {
    return (
      <header className="mb-3 flex items-center gap-3 rounded-[18px] bg-brand px-4 py-3 text-on-brand shadow-[0_8px_22px_rgb(var(--brand)/0.18)]">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/15">
          <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        </span>
        <h2 id={`cat-${category.id}-heading`} className="min-w-0 font-display text-[19px] font-extrabold leading-tight sm:text-[22px]">
          {name}
        </h2>
        <span className="ms-auto shrink-0 text-[9.5px] font-bold uppercase tracking-[0.2em] text-on-brand/60">{t('menuTag')}</span>
      </header>
    )
  }

  return (
    <header className="mb-4">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand text-on-brand shadow-sm">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`cat-${category.id}-heading`} className="truncate font-display text-[21px] font-extrabold leading-tight text-ink sm:text-[25px]">
            {name}
          </h2>
          {count > 0 && (
            <p className="mt-0.5 text-[11.5px] font-bold text-muted-50">
              {pick(`${count} dishes`, `${count} صنف`)}
            </p>
          )}
        </div>
      </div>
      <div className="relative aspect-[16/9] w-full overflow-hidden rounded-[22px] bg-hero shadow-[0_10px_28px_rgba(16,44,110,0.12)] sm:aspect-[16/5] sm:max-h-[240px]">
        <img
          src={photo}
          srcSet={small ? `${small} 640w, ${photo} 1200w` : undefined}
          sizes="(min-width: 1024px) 1024px, 100vw"
          alt={name}
          width={1200}
          height={675}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
          className="h-full w-full object-cover object-center"
          onError={(event) => { event.currentTarget.style.display = 'none' }}
        />
      </div>
    </header>
  )
}
