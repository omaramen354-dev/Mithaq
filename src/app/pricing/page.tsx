import { auth } from "@/lib/auth";
import { db } from "@/db";
import { paymentRequests, users } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import PricingClient from "./PricingClient";
import type { Metadata } from "next";
import { OG_IMAGE } from "@/lib/seo";
import { getPaymentConfig } from "@/lib/payment-config";

const PRICING_DESC =
  "باقات ميثاق: العقد الواحد، أساسي، موثّق، المستقل، المكاتب، والمراجعة القانونية — ادفع بـ USDT أو شام كاش، وتفعيل المزايا بعد تأكيد الدفع.";

export const metadata: Metadata = {
  title: "الأسعار والباقات — ميثاق",
  description: PRICING_DESC,
  alternates: { canonical: "/pricing" },
  openGraph: {
    title: "الأسعار والباقات — ميثاق",
    description: PRICING_DESC,
    url: "/pricing",
    siteName: "ميثاق",
    locale: "ar_AR",
    type: "website",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "الأسعار والباقات — ميثاق",
    description: PRICING_DESC,
    images: [OG_IMAGE.url],
  },
};

export const dynamic = "force-dynamic";

/* ============================================================
   /pricing — صفحة الأسعار (Server Component)
   عامة للضيوف والمسجلين (Guest-First): الضيف يرى الباقات
   ويُوجَّه للدخول عند الاشتراك. للمسجل: تُجلب طلباته الأخيرة
   من payment_requests لعرض حالتها مباشرة.
   ============================================================ */

export default async function PricingPage() {
  const session = await auth();
  const isLoggedIn = Boolean(session?.user?.dbId);

  let myRequests: { id: string; plan: string; status: string; createdAt: string }[] = [];
  let activePlan: string | null = null;
  if (isLoggedIn) {
    const [account] = await db.select({ plan: users.plan, expires: users.planExpiresAt, singleUsed: users.isSingleUsed })
      .from(users).where(eq(users.id, session!.user!.dbId!)).limit(1);
    if (account && account.plan !== "free" &&
        (account.plan === "single" ? !account.singleUsed : Boolean(account.expires && account.expires.getTime() > Date.now()))) {
      activePlan = account.plan;
    }
    const rows = await db
      .select({
        id: paymentRequests.id,
        plan: paymentRequests.plan,
        status: paymentRequests.status,
        createdAt: paymentRequests.createdAt,
      })
      .from(paymentRequests)
      .where(eq(paymentRequests.userId, session!.user!.dbId!))
      .orderBy(desc(paymentRequests.createdAt))
      .limit(6);
    myRequests = rows.map((r) => ({
      id: r.id,
      plan: r.plan,
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  return (
    <PricingClient
      isLoggedIn={isLoggedIn}
      userName={session?.user?.name || null}
      myRequests={myRequests}
      activePlan={activePlan}
      paymentConfig={getPaymentConfig()}
    />
  );
}
