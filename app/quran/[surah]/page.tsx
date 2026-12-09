import {permanentRedirect,notFound} from "next/navigation";
export default async function LegacyQuranSurah({params}:{params:Promise<{surah:string}>}){
 const {surah}=await params;const s=Number(surah);
 if(!/^\d{1,3}$/.test(surah)||s<1||s>114)notFound();
 permanentRedirect("/quran/indopak-digital-khatt/"+s+"/1");
}

export async function generateStaticParams() { return []; }
// Temporary ISR pause through 2026-12-29; review and restore normal caching after the 30-day spike rolls out.
export const dynamic = "force-dynamic";
