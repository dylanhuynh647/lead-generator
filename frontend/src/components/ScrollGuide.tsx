"use client";

import { useEffect, useRef } from "react";
import anime from "animejs";

export default function ScrollGuide() {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current.querySelector('.sg-arrow');
    if (!el) return;

    const anim = anime({
      targets: el,
      translateY: [0, 8],
      opacity: [1, 0.6],
      easing: 'easeInOutSine',
      duration: 900,
      direction: 'alternate',
      loop: true,
    });

    return () => anim.pause();
  }, []);

  return (
    <div ref={ref} className="pointer-events-none flex justify-center mt-4" aria-hidden="true">
      <div className="sg-arrow w-6 h-6 rounded-full bg-white/6 flex items-center justify-center">
        <svg className="w-3 h-3 text-white/75" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M19 12l-7 7-7-7" />
        </svg>
      </div>
    </div>
  );
}
