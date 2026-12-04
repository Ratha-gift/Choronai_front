export type MobileBannerAction = "none" | "category" | "product" | "link";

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

/** What the customer app shows; edited in Settings → Mobile App. */
export type MobileSettings = {
  shopName: string;
  announcement: string;
  telegramUrl: string;
  facebookUrl: string;
  pointsEnabled: boolean;
  showPromotions: boolean;
  showRecommended: boolean;
  showLatest: boolean;
  banners: MobileBanner[];
};

export const MOBILE_SETTINGS_KEY = "choronai-mobile-settings-v1";

export const MOBILE_DEFAULTS: MobileSettings = {
  shopName: "Choronai",
  announcement: "",
  telegramUrl: "",
  facebookUrl: "",
  pointsEnabled: false,
  showPromotions: true,
  showRecommended: true,
  showLatest: true,
  banners: [],
};
