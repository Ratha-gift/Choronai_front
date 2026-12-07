export type MobileBannerAction =
  | "none"
  | "category"
  | "product"
  | "link"
  | "catalog";

export type MobileBanner = {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  action: MobileBannerAction;
  target: string;
  active: boolean;
  start: string;
  end: string;
};

/** An E-catalog album: pictures shown in the app's photo gallery. */
export type MobileCatalogAlbum = {
  id: string;
  title: string;
  images: string[];
  active: boolean;
  start: string;
  end: string;
};

/** What the customer app shows; edited in Settings → Mobile App. */
export type MobileSettings = {
  shopName: string;
  announcement: string;
  telegramUrl: string;
  facebookUrl: string;
  /** Contact & Support rows: phone numbers you can tap to call. */
  supportPhones: string[];
  /** Contact & Support rows: Telegram links (one per account). */
  supportTelegrams: string[];
  pointsEnabled: boolean;
  showPromotions: boolean;
  showRecommended: boolean;
  showLatest: boolean;
  banners: MobileBanner[];
  catalogAlbums: MobileCatalogAlbum[];
};

export const MOBILE_SETTINGS_KEY = "choronai-mobile-settings-v1";

export const MOBILE_DEFAULTS: MobileSettings = {
  shopName: "Choronai",
  announcement: "",
  telegramUrl: "",
  facebookUrl: "",
  supportPhones: [],
  supportTelegrams: [],
  pointsEnabled: false,
  showPromotions: true,
  showRecommended: true,
  showLatest: true,
  banners: [],
  catalogAlbums: [],
};
