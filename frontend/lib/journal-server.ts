import "server-only";
import { cache } from "react";
import type { JournalArticle,JournalPage } from "./journal";
const base=()=>`${(process.env.NEXT_PUBLIC_API_URL??"http://localhost:3002").replace(/\/$/,"")}/api/journal`;
export async function getJournal(page=1,q=""):Promise<JournalPage>{const response=await fetch(`${base()}?page=${page}&q=${encodeURIComponent(q)}`,{cache:"no-store",signal:AbortSignal.timeout(10000)});if(!response.ok)throw new Error("دریافت مجله انجام نشد.");return response.json();}
export const getArticle=cache(async(slug:string):Promise<JournalArticle|null>=>{if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||slug.length>160)return null;const response=await fetch(`${base()}/${encodeURIComponent(slug)}`,{cache:"no-store",signal:AbortSignal.timeout(10000)});if(response.status===404)return null;if(!response.ok)throw new Error("دریافت مطلب انجام نشد.");return response.json();});
