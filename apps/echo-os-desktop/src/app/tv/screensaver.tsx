import { useEffect, useState } from "react";
import { Bot, Shield, Sparkles } from "lucide-react";
import type { TVProfileId } from "@/core/tv/preferences";

export interface TVScreensaverSlide {
  id: string;
  url: string;
  title?: string;
}

const DEFAULT_FALLBACK_SLIDES: TVScreensaverSlide[] = [
  { id: "ss-alpine", url: "/tv/wallpapers/alpine.png", title: "雪山晨光" },
  { id: "ss-orbit", url: "/tv/wallpapers/orbit.png", title: "地球夜弧" },
  { id: "ss-coast", url: "/tv/wallpapers/coast.png", title: "海岸日落" },
  { id: "ss-ocean", url: "/tv/wallpapers/ocean.png", title: "海洋流光" },
];

export function TVScreensaver({
  slides,
  reduceMotion = false,
  profile = "owner",
  activeSceneLabel = "标准客厅",
  activeTaskCount = 0,
  onWake,
}: {
  slides: TVScreensaverSlide[];
  reduceMotion?: boolean;
  profile?: TVProfileId;
  activeSceneLabel?: string;
  activeTaskCount?: number;
  onWake: () => void;
}) {
  const effectiveSlides = slides.length > 0 ? slides : DEFAULT_FALLBACK_SLIDES;
  const [index, setIndex] = useState(0);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (effectiveSlides.length <= 1) return;
    const cycle = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % effectiveSlides.length);
    }, 14_000);
    return () => window.clearInterval(cycle);
  }, [effectiveSlides.length]);

  useEffect(() => {
    const wake = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      onWake();
    };
    window.addEventListener("keydown", wake, true);
    window.addEventListener("pointerdown", wake, true);
    return () => {
      window.removeEventListener("keydown", wake, true);
      window.removeEventListener("pointerdown", wake, true);
    };
  }, [onWake]);

  const currentSlide = effectiveSlides[index % effectiveSlides.length]!;
  const timeText = now.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const dateText = now.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
  const profileLabel =
    profile === "elder" ? "长辈关怀" : profile === "kids" ? "儿童守护" : "标准模式";

  return (
    <div
      className="tv-screensaver"
      data-testid="tv-screensaver"
      data-reduce-motion={reduceMotion ? "true" : "false"}
      role="dialog"
      aria-modal="true"
      aria-label="ECHO 客厅动态屏保"
    >
      <img
        key={currentSlide.id}
        src={currentSlide.url}
        alt=""
        className="tv-screensaver-media"
      />
      <div className="tv-screensaver-scrim" aria-hidden="true" />
      <div className="tv-screensaver-footer">
        <div className="tv-screensaver-clock">
          <time>{timeText}</time>
          <p>{dateText}</p>
        </div>
        <div className="tv-screensaver-meta">
          {currentSlide.title && (
            <span className="tv-screensaver-pill">
              <Sparkles size={14} aria-hidden="true" />
              {currentSlide.title}
            </span>
          )}
          <span className="tv-screensaver-pill">
            <Shield size={14} aria-hidden="true" />
            {profileLabel} · {activeSceneLabel}
          </span>
          {activeTaskCount > 0 && (
            <span className="tv-screensaver-pill tv-screensaver-pill-accent">
              <Bot size={14} aria-hidden="true" />
              {activeTaskCount} 项 Echo 任务运行中
            </span>
          )}
          <small className="tv-screensaver-hint">按遥控器任意键或点击唤醒客厅</small>
        </div>
      </div>
    </div>
  );
}
