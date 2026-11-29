import AlsoOnQalamSection from "./components/AlsoOnQalamSection";
import Hero from "./components/Hero";
import ProblemSection from "./components/ProblemSection";
import BeforeAfterSection from "./components/BeforeAfterSection";
import HowItWorksSection from "./components/HowItWorksSection";
import JobGuidanceSection from "./components/JobGuidanceSection";
import WhoItsForSection from "./components/WhoItsForSection";
import FinalCtaSection from "./components/FinalCtaSection";
import DateStudioDiscoverySection from "./components/DateStudioDiscoverySection";

export default function Home() {
  return (
    <>
      {/* The Urdu hero is above the fold; preload its faces to avoid font-swap layout shifts. */}
      <link
        rel="preload"
        href="https://qalam-fonts-private-mirror.techforward009.workers.dev/fonts/Gulzar-Regular.woff2"
        as="font"
        type="font/woff2"
        crossOrigin="anonymous"
      />
      <link
        rel="preload"
        href="/fonts/NafeesNastaleeq-v1.02.woff2"
        as="font"
        type="font/woff2"
        crossOrigin="anonymous"
      />
      <link
        rel="preload"
        href="/fonts/MehrNastaliqWeb.woff2"
        as="font"
        type="font/woff2"
        crossOrigin="anonymous"
      />
      <div className="qalam-home bg-[#F7F5EF] font-sans text-[#11182A] dark:bg-[#0E1524] dark:text-[#F7F5EF]">
        <Hero />
        <JobGuidanceSection />
        <WhoItsForSection />
        <DateStudioDiscoverySection />
        <ProblemSection />
        <BeforeAfterSection />
        <HowItWorksSection />
        <AlsoOnQalamSection />
        <FinalCtaSection />
      </div>
    </>
  );
}
