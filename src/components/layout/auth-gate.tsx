"use client";
import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "@/lib/auth";
import { useWorkspaceReady } from "@/lib/sync";
import { useHydrated } from "@/lib/store";
import { LogoLoader } from "@/components/ui/logo-loader";

/** Shows its children only to a signed-in user; others go to /login. */
export function AuthGate({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  const session = useSession();
  const ready = useWorkspaceReady();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (hydrated && !session)
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [hydrated, session, router, pathname]);
  if (!hydrated || !session || !ready) return <LogoLoader />;
  return <>{children}</>;
}
