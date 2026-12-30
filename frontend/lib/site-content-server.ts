import "server-only";
import { cache } from "react";
import type { SiteContent } from "./site-content";
export const getSiteContent=cache(async():Promise<SiteContent>=>{
  const base=(process.env.NEXT_PUBLIC_API_URL??"http://localhost:3002").replace(/\/$/,"");
  const response=await fetch(`${base}/api/site-content`,{cache:"no-store",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error("دریافت محتوای سایت انجام نشد.");
  return response.json();
});
