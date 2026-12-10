/**
 * Demo data for the fixtures backend.
 *
 * This is not product content: it exists so the shop page, the menu rendering, the
 * QR flow and the print preview can be opened and judged before the real backend
 * has any rows. It is shaped exactly like what the backend returns, so switching
 * the data source changes nothing in the pages.
 *
 * Prices, names and the shop itself are placeholders and are meant to be deleted
 * the moment a real shop exists.
 */

export const DEMO_SHOP_ID = 'demo'

export const demoShop = {
  id: DEMO_SHOP_ID,
  name_ar: 'مطعم تجريبي',
  name_en: 'Demo Restaurant',
  description: 'بيانات تجريبية لعرض شكل المنيو قبل ربط قاعدة البيانات.',
  description_en: 'Placeholder data used to show the menu layout before the backend is connected.',
  phone: null,
  whatsapp: null,
  address: 'عنوان تجريبي',
  address_en: 'Placeholder address',
  map_url: null,
  latitude: null,
  longitude: null,
  timezone: 'Africa/Cairo',
  currency: 'EGP',
  currency_label: 'جنيه',
  brand_color: null,
  logo_url: null,
  cover_url: null,
  theme_overrides: null,
}

interface DemoItem {
  id: string
  name: string
  nameEn: string
  category: string
  sizes: { label: string; price: number }[]
}

const CATEGORIES = [
  { id: 'grilled', name: 'أسماك مشوية', nameEn: 'Grilled fish' },
  { id: 'fried', name: 'أسماك مقلية', nameEn: 'Fried fish' },
  { id: 'sides', name: 'أطباق جانبية', nameEn: 'Sides' },
]

/** Price ladders are per kilo, the way a fish restaurant sells. */
const ITEMS: DemoItem[] = [
  { id: 'd1', name: 'سمك بلطي', nameEn: 'Tilapia', category: 'grilled', sizes: [{ label: 'كيلو', price: 180 }, { label: 'نصف كيلو', price: 95 }] },
  { id: 'd2', name: 'سمك دنيس', nameEn: 'Sea bream', category: 'grilled', sizes: [{ label: 'كيلو', price: 260 }, { label: 'نصف كيلو', price: 135 }] },
  { id: 'd3', name: 'سمك قاروص', nameEn: 'Sea bass', category: 'grilled', sizes: [{ label: 'كيلو', price: 280 }, { label: 'نصف كيلو', price: 145 }] },
  { id: 'd4', name: 'جمبري جامبو', nameEn: 'Jumbo shrimp', category: 'grilled', sizes: [{ label: 'كيلو', price: 420 }, { label: 'نصف كيلو', price: 215 }] },
  { id: 'd5', name: 'سمك بوري', nameEn: 'Mullet', category: 'fried', sizes: [{ label: 'كيلو', price: 200 }, { label: 'نصف كيلو', price: 105 }] },
  { id: 'd6', name: 'رنجة', nameEn: 'Herring', category: 'fried', sizes: [{ label: 'كيلو', price: 160 }, { label: 'نصف كيلو', price: 85 }] },
  { id: 'd7', name: 'طبق أرز صيادية', nameEn: 'Sayadieh rice', category: 'sides', sizes: [{ label: 'طبق', price: 45 }] },
  { id: 'd8', name: 'سلطة طحينة', nameEn: 'Tahini salad', category: 'sides', sizes: [{ label: 'طبق', price: 25 }] },
]

/** One row per size, exactly like the catalog read returns. */
export const demoCatalog = ITEMS.flatMap((item, itemIndex) =>
  item.sizes.map((size, sizeIndex) => {
    const category = CATEGORIES.find((c) => c.id === item.category)
    return {
      product_id: item.id,
      product_name: item.name,
      product_name_en: item.nameEn,
      size: size.label,
      unit_price: size.price,
      ingredients: null,
      ingredients_en: null,
      category_id: item.category,
      category_name: category?.name ?? item.category,
      category_name_en: category?.nameEn ?? null,
      subcategory_id: null,
      subcategory_name: null,
      product_sort_order: itemIndex,
      size_sort_order: sizeIndex,
      is_active: true,
      product_is_active: true,
      seasonal_price: true,
    }
  }),
)

export const demoCategories = CATEGORIES.map((category, index) => ({
  id: category.id,
  name: category.name,
  name_en: category.nameEn,
  image_url: null,
  sort_order: index,
  is_active: true,
}))

/** Size labels, as the shop set them. A fish restaurant sells by weight. */
export const demoSizeLabels = [
  { label_ar: 'كيلو', label_en: 'kg' },
  { label_ar: 'نصف كيلو', label_en: 'half kg' },
  { label_ar: 'طبق', label_en: 'plate' },
]

/** What `get_menu_bundle` returns: one read for the whole visitor menu. */
export const demoMenuBundle = {
  shop: demoShop,
  catalog: demoCatalog,
  categories: demoCategories,
  addons: [],
  size_labels: demoSizeLabels,
}
