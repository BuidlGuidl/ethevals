"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Logo } from "./logo";
import { repo, runGuideUrl } from "../src/repo";

type Flight = { x: number; y: number; width: number; height: number; dx: number; dy: number; scale: number };

// The hero logo shrinking into its place in the navigation, once, as the hero scrolls away.
function LogoFlight({ flight, onEnd }: { flight: Flight; onEnd: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Without the Web Animations API the logo just switches places.
    if (typeof box.current!.animate !== "function") { onEnd(); return; }
    const animation = box.current!.animate([
      { transform: "none" },
      { transform: `translate(${flight.dx}px, ${flight.dy}px) scale(${flight.scale})` },
    ], { duration: 480, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "forwards" });
    animation.onfinish = onEnd;
    return () => { animation.onfinish = null; animation.cancel(); };
  }, [flight, onEnd]);
  return <div ref={box} aria-hidden="true" className="logo-flight"
    style={{ left: flight.x, top: flight.y, width: flight.width, height: flight.height }}><Logo id="flight-logo" /></div>;
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const brand = useRef<HTMLAnchorElement>(null);
  const [inHero, setInHero] = useState(false);
  const [flight, setFlight] = useState<Flight | null>(null);
  const land = useCallback(() => setFlight(null), []);
  useEffect(() => {
    const logo = document.getElementById("hero-logo");
    if (!logo) return;
    let first = true, wasVisible = true;
    const observer = new IntersectionObserver(([entry]) => {
      const visible = entry.intersectionRatio >= .5;
      setInHero(visible);
      if (!first && wasVisible && !visible && brand.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const a = logo.getBoundingClientRect(), b = brand.current.getBoundingClientRect();
        if (a.width > 0) setFlight({ x: a.left, y: a.top, width: a.width, height: a.height,
          dx: b.left - a.left, dy: b.top - a.top, scale: b.width / a.width });
      }
      first = false;
      wasVisible = visible;
    }, { rootMargin: "-60px 0px 0px 0px", threshold: [0, .5, 1] });
    observer.observe(logo);
    // Leaving the page mid-flight takes the flying logo with it.
    return () => { observer.disconnect(); land(); };
  }, [pathname, land]);
  const hideBrand = pathname === "/" && inHero;
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <nav className="topnav" aria-label="Site">
      <Link ref={brand} className={`brand ${hideBrand || flight ? "brand-hidden" : ""}`} href="/" aria-label="ETH Evals"><Logo id="nav-logo" /></Link>
      <span className={`navtag ${hideBrand ? "brand-hidden" : ""}`}>The open benchmark for AI on Ethereum</span>
      <div className="navlinks"><Link href="/" aria-current={pathname === "/" ? "page" : undefined}>Results</Link>
        <Link href="/compare/" aria-current={pathname === "/compare/" || pathname === "/compare" ? "page" : undefined}>Compare</Link>
        <Link href="/evals/" aria-current={pathname === "/evals/" ? "page" : undefined}>Tasks</Link>
        <Link href="/how-it-works/" aria-current={pathname === "/how-it-works/" ? "page" : undefined}>How it works</Link>
        <a href={repo} target="_blank" rel="noreferrer">GitHub ↗</a></div>
    </nav>
    {flight && <LogoFlight flight={flight} onEnd={land} />}
    {children}
    <footer className="sitefoot"><b>ETH Evals</b><span className="footer-description"><span>Measuring how well models understand and operate on Ethereum</span><span aria-hidden="true">·</span>
      <a className="dataset-link" href="https://huggingface.co/datasets/buidlguidl/ethevals" target="_blank" rel="noreferrer">
        <Image src="/logos/huggingface.svg" width={20} height={19} alt="" />Hugging Face dataset ↗</a><span aria-hidden="true">·</span>
      <a href={runGuideUrl} target="_blank" rel="noreferrer">Run ETH Evals locally ↗</a></span></footer>
  </>;
}
