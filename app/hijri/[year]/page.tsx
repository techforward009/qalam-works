import { notFound } from "next/navigation";
import { getReviewedPakistanHijriMonth } from "@/app/tools/date-converter/utils/hijri-authority/resolveOfficialHijriMonth";
import { DateStudioRouteNav } from "@/app/components/date-studio/DateStudioRouteNav";
import { HijriYearDashboard, type HijriYearMonthSummary } from "@/app/components/date-studio/HijriYearDashboard";
import { convert } from "@/app/tools/date-converter/utils/dateEngine";

function isSupportedHijriYear(year: number) {
  if (!Number.isInteger(year) || year < 1317 || year > 1500) return false;
  try {
    return Boolean(convert("hijri", { year, month: 1, day: 1 }).gregorian);
  } catch {
    return false;
  }
}

function hijriMonthDays(year: number, month: number) {
  const candidate = convert("hijri", { year, month, day: 30 });
  return candidate.hijri.year === year && candidate.hijri.month === month && candidate.hijri.day === 30 ? 30 : 29;
}

export default async function HijriYearPage({ params }: { params: Promise<{ year: string }> }) {
  const { year } = await params;
  const y = Number(year);
  if (!isSupportedHijriYear(y)) notFound();

  const months: HijriYearMonthSummary[] = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const reviewed = getReviewedPakistanHijriMonth(y, month);
    const days = reviewed?.days.length ?? hijriMonthDays(y, month);
    return {
      month,
      days,
      start: reviewed?.days[0].gregorian ?? convert("hijri", { year: y, month, day: 1 }).gregorian,
      end: reviewed?.days[days - 1].gregorian ?? convert("hijri", { year: y, month, day: days }).gregorian,
      source: reviewed ? "pakistan" as const : "tabular" as const,
      complete: reviewed?.complete ?? false,
    };
  });

  const gregorianStart = months[0].start;

  return (
    <main className="mx-auto max-w-7xl p-4 sm:p-6">
      <DateStudioRouteNav
        previousHref={y > 1317 ? `/hijri/${y - 1}` : undefined}
        nextHref={y < 1500 ? `/hijri/${y + 1}` : undefined}
        periodLabel={{ en: `${y} AH`, ur: `${y} ھ` }}
        currentCalendar="hijri"
        counterpartHref={`/calendar/${gregorianStart.year}`}
        counterpartLabel={{ en: "Explore Gregorian year", ur: "عیسوی سال دیکھیں" }}
      />
      <HijriYearDashboard year={y} months={months} />
    </main>
  );
}

export async function generateStaticParams() { return []; }
// Temporary ISR pause through 2026-12-29; review and restore normal caching after the 30-day spike rolls out.
export const dynamic = "force-dynamic";
