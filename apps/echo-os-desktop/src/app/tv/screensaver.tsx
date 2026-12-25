import { useEffect, useState } from "react";
import { displayArtwork } from "@/appliance/desktop-wallpaper";
import { Bot, Heart, Moon, Shield, Sparkles, Sun } from "lucide-react";
import { resolveCircadianTheme } from "@/core/tv/circadian-ambience";
import { fetchLivingRoomShowcase } from "@/core/tv/family-showcase-api";
import { DEFAULT_TV_WALLPAPER_URL, type TVProfileId } from "@/core/tv/preferences";

export interface TVScreensaverSlide {
  id: string;
  url: string;
  title?: string;
  isFamilyMemory?: boolean;
}

const DEFAULT_FALLBACK_SLIDES: TVScreensaverSlide[] = [
  { id: "ss-universe", url: displayArtwork(DEFAULT_TV_WALLPAPER_URL), title: "星弧" },
  { id: "ss-living", url: displayArtwork("/echo/wallpaper-living-2560.webp"), title: "雾林" },
  { id: "ss-dunes", url: displayArtwork("/echo/wallpaper-serenity-2560.webp"), title: "玫瑰沙丘" },
  { id: "ss-shore", url: displayArtwork("/echo/wallpaper-nature-2560.webp"), title: "暮湾" },
  { id: "ss-alpine", url: "/tv/wallpapers/alpine.webp", title: "雪山晨光" },
  { id: "ss-orbit", url: "/tv/wallpapers/orbit.webp", title: "地球夜弧" },
  { id: "ss-coast", url: "/tv/wallpapers/coast.webp", title: "海岸日落" },
  { id: "ss-ocean", url: "/tv/wallpapers/ocean.webp", title: "海洋流光" },
];

export function TVScreensaver({
  slides,
  reduceMotion = false,
  profile = "owner",
  activeSceneLabel = "标准客厅",
  activeTaskCount = 0,
  spaceId = "space_home",
  onWake,
}: {
  slides: TVScreensaverSlide[];
  reduceMotion?: boolean;
  profile?: TVProfileId;
  activeSceneLabel?: string;
  activeTaskCount?: number;
  spaceId?: string;
  onWake: () => void;
}) {
  const [familySlides, setFamilySlides] = useState<TVScreensaverSlide[]>([]);
  const [index, setIndex] = useState(0);
  const [prevSlide, setPrevSlide] = useState<TVScreensaverSlide | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;
    void fetchLivingRoomShowcase(spaceId).then((items) => {
      if (!active || items.length === 0) return;
      setFamilySlides(
        items.map((item) => ({
          id: `family-${item.id}`,
          url: item.uri,
          title: item.title,
          isFamilyMemory: true,
        })),
      );
      setIndex(0);
    });
    return () => {
      active = false;
    };
  }, [spaceId]);

  const baseSlides = slides.length > 0 ? slides : DEFAULT_FALLBACK_SLIDES;
  const effectiveSlides = familySlides.length > 0 ? [...familySlides, ...baseSlides] : baseSlides;

  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (effectiveSlides.length <= 1) return;
    const cycle = window.setInterval(() => {
      setIndex((prev) => {
        const retired = effectiveSlides[prev % effectiveSlides.length] ?? null;
        if (!reduceMotion && retired) {
          setPrevSlide(retired);
        }
        return (prev + 1) % effectiveSlides.length;
      });
    }, 14_000);
    return () => window.clearInterval(cycle);
  }, [effectiveSlides.length, reduceMotion]);

  useEffect(() => {
    if (!prevSlide) return;
    const timer = window.setTimeout(() => setPrevSlide(null), 1150);
    return () => window.clearTimeout(timer);
  }, [prevSlide]);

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
  const circadian = resolveCircadianTheme(now);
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
      data-circadian-phase={circadian.phase}
      role="dialog"
      aria-modal="true"
      aria-label="ECHO 客厅动态屏保"
    >
      {prevSlide && prevSlide.id !== currentSlide.id && (
        <img
          key={`prev-${prevSlide.id}`}
          src={prevSlide.url}
          alt=""
          className="tv-screensaver-media"
        />
      )}
      <img
        key={currentSlide.id}
        src={currentSlide.url}
        alt=""
        className={
          prevSlide && prevSlide.id !== currentSlide.id
            ? "tv-screensaver-media tv-screensaver-media-in"
            : "tv-screensaver-media"
        }
      />
      <div
        className="tv-screensaver-scrim"
        style={{ background: circadian.scrimCss }}
        aria-hidden="true"
      />
      <div className="tv-screensaver-footer">
        <div className="tv-screensaver-clock">
          <time>{timeText}</time>
          <p>{dateText}</p>
        </div>
        <div className="tv-screensaver-meta">
          {currentSlide.isFamilyMemory && (
            <span
              className="tv-screensaver-pill tv-screensaver-pill-accent"
              data-testid="tv-screensaver-family-badge"
            >
              <Heart size={14} aria-hidden="true" />
              家庭记忆 · 已授权大屏
            </span>
          )}
          {currentSlide.title && (
            <span className="tv-screensaver-pill">
              <Sparkles size={14} aria-hidden="true" />
              {currentSlide.title}
            </span>
          )}
          <span className="tv-screensaver-pill">
            {circadian.phase === "night" ? (
              <Moon size={14} aria-hidden="true" />
            ) : (
              <Sun size={14} aria-hidden="true" />
            )}
            {circadian.label}
          </span>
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
