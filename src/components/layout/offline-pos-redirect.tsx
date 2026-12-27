"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { POS_PATH, shouldOpenPos } from "@/lib/offline-pos";
import { PosPage } from "@/features/pos/pos-screen";
import { usePermissions } from "@/features/settings/permissions";
import { useLanguage } from "@/i18n";
import { useSyncStatus } from "@/lib/sync";
import { notify } from "@/lib/toast";
import { useOnline } from "@/lib/use-online";

/**
 * Offline mode only supports selling, so other pages hand over to the POS.
 * The POS renders in this tab instead of navigating: an offline browser cannot
 * fetch the /pos route, and a navigation would land on the offline error page.
 * Once opened it stays on screen after reconnecting so an unfinished sale is
 * never dropped.
 */
export function OfflinePosRedirect() {
  const router = useRouter();
  const pathname = usePathname();
  const online = useOnline();
  const { status } = useSyncStatus();
  const { canOpen } = usePermissions();
  const { l } = useLanguage();
  const [shown, setShown] = useState(false);
  const canSell = canOpen("pos");
  const offline = !online || status === "offline";
  const target = shouldOpenPos(pathname, offline, canSell);

  if (pathname === POS_PATH) {
    if (shown) setShown(false);
  } else if (target && !shown) {
    setShown(true);
  }

  const active = shown && canSell && pathname !== POS_PATH;

  useEffect(() => {
    if (!active) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [active]);

  const exit = () => {
    if (offline) {
      notify(
        l([
          "Offline: the POS stays open until the connection returns.",
          "អូហ្វឡាញ៖ ផ្ទាំងលក់នឹងនៅបើករហូតដល់មានការតភ្ជាប់វិញ។",
        ]),
        "info",
      );
      return;
    }
    setShown(false);
    router.push("/");
  };

  if (!active) return null;

  return (
    <div
      className="offline-pos"
      role="region"
      aria-label="Point of Sale"
      onClickCapture={(event) => {
        const link = (event.target as Element | null)?.closest?.("a[href]");
        if (!link) return;
        if (offline) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        setShown(false);
      }}
    >
      <PosPage onExit={exit} />
    </div>
  );
}
