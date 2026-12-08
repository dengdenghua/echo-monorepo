import { useEffect, useRef } from "react";

import {
  liquidGlassSurfaceBounds,
  visibleLiquidGlassSurfaces,
} from "@/appliance/liquid-glass-surfaces";
import {
  LIQUID_GLASS_MOTION_EVENT,
  type LiquidGlassMotionDetail,
} from "@/appliance/liquid-glass-motion";
import { DESKTOP_WALLPAPER_URL } from "@/appliance/desktop-wallpaper";
import {
  calculateLiquidScissor,
  createLiquidGlassFrameScheduler,
  LIQUID_GLASS_INTERACTION_SETTLE_MS,
  liquidGlassShaderTuning,
  liquidGlassSurfaceOptics,
  liquidIntensityScale,
  nativeLiquidGlassOwnsOptics,
} from "./liquid-glass-webgl-math";
import { MAX_LENSES } from "./liquid-glass-webgl-shaders";
import {
  buildGaussianMipChain,
  createBlurProgram,
  createProgram,
  createWallpaperTexture,
  type LiquidProgram,
} from "./liquid-glass-webgl-gl";

export * from "./liquid-glass-webgl-math";

/**
 * A transparent, full-viewport WebGL compositor for the few high-value glass
 * surfaces. The shader samples the exact wallpaper crop and paints only
 * inside real DOM bounds; content remains ordinary sharp DOM above it.
 */
export function MacLiquidGlassWebGL({
  wallpaperUrl = DESKTOP_WALLPAPER_URL,
}: {
  /** The texture refracted under the glass; must match the visible wallpaper. */
  wallpaperUrl?: string;
} = {}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wallpaperUrlRef = useRef(wallpaperUrl);
  const loadWallpaperRef = useRef<((url: string) => void) | null>(null);
  wallpaperUrlRef.current = wallpaperUrl;

  useEffect(() => {
    const canvas = canvasRef.current;
    const root = canvas?.closest<HTMLElement>(".macos-desktop-root");
    if (!canvas || !root) return;

    if (typeof WebGL2RenderingContext === "undefined") {
      canvas.dataset.liquidWebgl = "fallback";
      root.dataset.liquidWebgl = "fallback";
      return;
    }

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      powerPreference: "low-power",
    });
    if (!gl) {
      canvas.dataset.liquidWebgl = "fallback";
      root.dataset.liquidWebgl = "fallback";
      return;
    }

    let programInfo: LiquidProgram;
    try {
      programInfo = createProgram(gl);
    } catch (error) {
      console.warn("[echo] Liquid Glass WebGL unavailable", error);
      canvas.dataset.liquidWebgl = "fallback";
      root.dataset.liquidWebgl = "fallback";
      return;
    }

    const positionBuffer = gl.createBuffer();
    if (!positionBuffer) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    gl.useProgram(programInfo.program);
    gl.enableVertexAttribArray(programInfo.position);
    gl.vertexAttribPointer(programInfo.position, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1i(programInfo.wallpaper, 0);

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pointer = { x: window.innerWidth / 2, y: window.innerHeight * 0.18 };
    let texture: WebGLTexture | null = null;
    let textureWidth = 1;
    let textureHeight = 1;
    let disposed = false;
    let needsLayout = true;
    let lensCount = 0;
    let renderedFrames = 0;
    let pointerWasOverGlass = false;
    let activeLoadToken = 0;
    let activeRequestedUrl = "";
    let pendingImage: HTMLImageElement | null = null;
    canvas.dataset.liquidOpticalModel = "snell-fresnel-beer-lambert";
    canvas.dataset.liquidTextureSamples = "3";
    canvas.dataset.liquidRenderMode = "event-driven";
    const lensData = new Float32Array(MAX_LENSES * 4);
    const lensParams = new Float32Array(MAX_LENSES * 4);

    const nativeOwnsOptics = () =>
      nativeLiquidGlassOwnsOptics(
        root.dataset.liquidNative,
        root.dataset.liquidNativeBackend,
      );

    const resize = () => {
      const ratio = Math.min(1.35, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(root.clientWidth * ratio));
      const height = Math.max(1, Math.round(root.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        needsLayout = true;
      }
    };

    const syncLenses = () => {
      const ratio = canvas.width / Math.max(1, root.clientWidth);
      const rootBounds = root.getBoundingClientRect();
      const lenses = visibleLiquidGlassSurfaces(root);
      lensData.fill(0);
      lensParams.fill(0);
      lenses.forEach((element, index) => {
        const bounds = liquidGlassSurfaceBounds(element);
        const style = getComputedStyle(element);
        const left = (bounds.left - rootBounds.left) * ratio;
        const bottom = (rootBounds.bottom - bounds.bottom) * ratio;
        const width = bounds.width * ratio;
        const height = bounds.height * ratio;
        const radius = Math.min(
          Number.parseFloat(style.borderTopLeftRadius) * ratio || 18 * ratio,
          width / 2,
          height / 2,
        );
        const dock = element.classList.contains("mac-dock");
        const optics = liquidGlassSurfaceOptics(
          element.dataset.liquidSurface,
          dock,
        );
        const edgeWidth = Math.min(
          optics.edgeWidth * ratio,
          height * (dock ? 0.05 : 0.26),
        );
        lensData.set([left, bottom, width, height], index * 4);
        lensParams.set(
          [radius, edgeWidth, optics.thicknessScale, optics.alpha],
          index * 4,
        );
      });
      lensCount = lenses.length;
      let drawPixels = 0;
      for (let index = 0; index < lensCount; index += 1) {
        drawPixels +=
          Math.ceil(lensData[index * 4 + 2] ?? 0) *
          Math.ceil(lensData[index * 4 + 3] ?? 0);
      }
      canvas.dataset.liquidLensCount = String(lensCount);
      canvas.dataset.liquidDrawPixels = String(drawPixels);
      canvas.dataset.liquidDrawCoverage = (
        drawPixels / Math.max(1, canvas.width * canvas.height)
      ).toFixed(4);
      needsLayout = false;
    };

    const render = (timestamp: number): boolean => {
      if (disposed || !texture) return false;
      resize();
      if (needsLayout) syncLenses();

      const ratio = canvas.width / Math.max(1, root.clientWidth);
      const rootBounds = root.getBoundingClientRect();
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(programInfo.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform2f(programInfo.resolution, canvas.width, canvas.height);
      gl.uniform2f(programInfo.textureSize, textureWidth, textureHeight);
      gl.uniform2f(
        programInfo.pointer,
        (pointer.x - rootBounds.left) * ratio,
        (rootBounds.bottom - pointer.y) * ratio,
      );
      gl.uniform1f(programInfo.time, timestamp / 1000);
      gl.uniform1f(programInfo.motion, reducedMotion.matches ? 0 : 1);
      gl.uniform1f(
        programInfo.intensity,
        liquidIntensityScale(root.dataset.liquidIntensity),
      );
      const tuning = liquidGlassShaderTuning(root.dataset);
      gl.uniform1f(programInfo.ior, tuning.ior);
      gl.uniform1f(programInfo.thickness, tuning.thickness * ratio);
      gl.uniform1f(programInfo.roughness, tuning.roughness);
      gl.uniform1f(programInfo.dispersion, tuning.dispersion);
      gl.uniform1f(programInfo.absorption, tuning.absorption);
      gl.uniform1f(
        programInfo.softMaterial,
        root.classList.contains("mac-liquid-softlight") ? 1 : 0,
      );
      gl.uniform1f(programInfo.opacity, tuning.opacity);
      gl.uniform1f(programInfo.colourSaturation, tuning.saturation);
      gl.uniform3f(programInfo.tint, ...tuning.tint);
      gl.uniform1i(programInfo.lensCount, 1);
      gl.enable(gl.SCISSOR_TEST);
      for (let index = 0; index < lensCount; index += 1) {
        const offset = index * 4;
        const scissor = calculateLiquidScissor(
          lensData[offset] ?? 0,
          lensData[offset + 1] ?? 0,
          lensData[offset + 2] ?? 0,
          lensData[offset + 3] ?? 0,
          canvas.width,
          canvas.height,
        );
        if (!scissor) continue;
        gl.scissor(scissor.x, scissor.y, scissor.width, scissor.height);
        gl.uniform4fv(
          programInfo.lenses,
          lensData.subarray(offset, offset + 4),
        );
        gl.uniform4fv(
          programInfo.lensParams,
          lensParams.subarray(offset, offset + 4),
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.SCISSOR_TEST);
      renderedFrames += 1;
      canvas.dataset.liquidRenderedFrames = String(renderedFrames);
      return !reducedMotion.matches && lensCount > 0;
    };

    const scheduler = createLiquidGlassFrameScheduler({
      requestFrame: (callback) => window.requestAnimationFrame(callback),
      cancelFrame: (handle) => window.cancelAnimationFrame(handle),
      now: () => performance.now(),
      isVisible: () => !document.hidden,
      render,
      onStateChange: (state) => {
        canvas.dataset.liquidRenderState = state;
      },
    });

    const requestRender = (animateForMs = 0) => {
      if (disposed || !texture) return;
      if (nativeOwnsOptics()) {
        scheduler.suspend();
        return;
      }
      scheduler.request(reducedMotion.matches ? 0 : Math.max(0, animateForMs));
    };
    const handlePointer = (event: PointerEvent) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      const overGlass =
        event.target instanceof Element &&
        !!event.target.closest("[data-liquid-surface]");
      if (overGlass || pointerWasOverGlass) {
        requestRender(overGlass ? LIQUID_GLASS_INTERACTION_SETTLE_MS : 0);
      }
      pointerWasOverGlass = overGlass;
    };
    const handleLayout = () => {
      needsLayout = true;
      requestRender(LIQUID_GLASS_INTERACTION_SETTLE_MS);
    };
    const handleLiquidMotion = (event: Event) => {
      const detail = (event as CustomEvent<LiquidGlassMotionDetail>).detail;
      if (!detail) return;
      if (detail.layout) needsLayout = true;
      requestRender(Math.min(500, Math.max(0, detail.settleMs)));
    };
    const handleMotionPreference = () => {
      scheduler.suspend();
      requestRender(
        reducedMotion.matches ? 0 : LIQUID_GLASS_INTERACTION_SETTLE_MS,
      );
    };
    const handleVisibility = () => {
      if (document.hidden) {
        scheduler.suspend();
        return;
      }
      needsLayout = true;
      requestRender(LIQUID_GLASS_INTERACTION_SETTLE_MS);
    };
    const handleContextLoss = (event: Event) => {
      event.preventDefault();
      root.dataset.liquidWebgl = "fallback";
      canvas.dataset.liquidWebgl = "fallback";
    };

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(handleLayout);
    resizeObserver?.observe(root);
    const mutationObserver = new MutationObserver(handleLayout);
    mutationObserver.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "class",
        "hidden",
        "data-liquid-intensity",
        "data-liquid-transparency",
        "data-liquid-refraction",
        "data-liquid-frost",
        "data-liquid-thickness",
        "data-liquid-dispersion",
        "data-liquid-saturation",
        "data-liquid-tint",
        "data-liquid-tint-strength",
        "data-liquid-native",
        "data-liquid-native-backend",
      ],
    });
    window.addEventListener("resize", handleLayout);
    window.addEventListener("pointermove", handlePointer, { passive: true });
    window.addEventListener(LIQUID_GLASS_MOTION_EVENT, handleLiquidMotion);
    document.addEventListener("visibilitychange", handleVisibility);
    canvas.addEventListener("webglcontextlost", handleContextLoss);
    reducedMotion.addEventListener?.("change", handleMotionPreference);

    const loadWallpaper = (url: string) => {
      if (disposed || !url || url === activeRequestedUrl) return;
      activeRequestedUrl = url;
      activeLoadToken += 1;
      const token = activeLoadToken;
      if (pendingImage) {
        pendingImage.onload = null;
        pendingImage.onerror = null;
      }

      const nextImage = new Image();
      pendingImage = nextImage;
      nextImage.decoding = "async";
      nextImage.onload = () => {
        if (disposed || token !== activeLoadToken) return;
        const nextTexture = createWallpaperTexture(gl, nextImage);

        // Swap the box-filtered chain for a Gaussian one so frost reads as
        // isotropic scatter instead of blocky mip levels. One-off cost per
        // wallpaper; the render loop still samples three times.
        let frostQuality = "box-mipmap";
        try {
          const blur = createBlurProgram(gl);
          const built = buildGaussianMipChain(
            gl,
            nextTexture,
            nextImage.naturalWidth,
            nextImage.naturalHeight,
            blur,
            positionBuffer,
            nextImage,
          );
          gl.deleteProgram(blur.program);
          if (built) frostQuality = "gaussian-mipmap";
        } catch (error) {
          console.warn(
            "[echo] Liquid Glass Gaussian mip chain unavailable",
            error,
          );
        }

        const prevTexture = texture;
        texture = nextTexture;
        if (prevTexture) gl.deleteTexture(prevTexture);
        textureWidth = nextImage.naturalWidth || 1;
        textureHeight = nextImage.naturalHeight || 1;
        canvas.dataset.liquidFrostQuality = frostQuality;

        // The blur passes rebind the array buffer and attribute pointer; render()
        // re-sets everything else it depends on each frame.
        gl.useProgram(programInfo.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
        gl.enableVertexAttribArray(programInfo.position);
        gl.vertexAttribPointer(programInfo.position, 2, gl.FLOAT, false, 0, 0);
        gl.uniform1i(programInfo.wallpaper, 0);

        resize();
        syncLenses();
        canvas.dataset.liquidWebgl = "ready";
        canvas.dataset.liquidRenderedFrames = String(renderedFrames);
        root.dataset.liquidWebgl = "ready";
        requestRender();
      };
      nextImage.onerror = () => {
        if (disposed || token !== activeLoadToken) return;
        if (!texture) {
          canvas.dataset.liquidWebgl = "fallback";
          root.dataset.liquidWebgl = "fallback";
        }
      };
      nextImage.src = url;
    };

    loadWallpaperRef.current = loadWallpaper;
    loadWallpaper(wallpaperUrlRef.current);

    return () => {
      disposed = true;
      loadWallpaperRef.current = null;
      if (pendingImage) {
        pendingImage.onload = null;
        pendingImage.onerror = null;
      }
      scheduler.dispose();
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", handleLayout);
      window.removeEventListener("pointermove", handlePointer);
      window.removeEventListener(LIQUID_GLASS_MOTION_EVENT, handleLiquidMotion);
      document.removeEventListener("visibilitychange", handleVisibility);
      canvas.removeEventListener("webglcontextlost", handleContextLoss);
      reducedMotion.removeEventListener?.("change", handleMotionPreference);
      if (texture) gl.deleteTexture(texture);
      gl.deleteBuffer(positionBuffer);
      gl.deleteProgram(programInfo.program);
      if (root.dataset.liquidWebgl === "ready") {
        delete root.dataset.liquidWebgl;
      }
    };
  }, []);

  useEffect(() => {
    loadWallpaperRef.current?.(wallpaperUrl);
  }, [wallpaperUrl]);

  return (
    <canvas
      ref={canvasRef}
      className="mac-liquid-webgl"
      data-liquid-webgl="loading"
      aria-hidden="true"
    />
  );
}
