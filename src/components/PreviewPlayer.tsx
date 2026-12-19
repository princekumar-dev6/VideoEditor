import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Sparkles,
  Crosshair,
  X,
} from 'lucide-react';
import type {
  EditDecisionList,
  VideoMetadata,
  ZoomTargetCue,
} from '../types/edl';
import {
  computeOutputDimensions,
  drawCompositedFrame,
  formatTime,
  mapOutputTimeToSource,
} from '../engine/edlUtils';
import { createAudioBufferFromPcm } from '../engine/audioExtractor';
import { spliceEditedAudio } from '../engine/audioDsp';
import { renderAnimatedCaptions } from '../engine/captionRenderer';
import { renderMotionGraphics } from '../engine/motionGraphics';
import {
  getCanvasColorFilter,
  renderVisualEffectsAndTransitions,
} from '../engine/visualEffects';
import { evaluateReframeAtSourceTime } from '../engine/smartReframe';
import {
  computeScreenStudioWindowRect,
  drawScreenStudioFrame,
  evaluateFocalZoomAtTime,
} from '../engine/screenStudioRenderer';
import {
  renderBrandWatermark,
  renderChannelIntroFrame,
  renderChannelOutroFrame,
  renderChapterCardFrame,
} from '../engine/introAndChapterRenderer';
import { preloadBrandLogoImage } from '../engine/brandKitStore';
import {
  preloadBRollImages,
  renderBRollOverlay,
} from '../engine/brollEngine';

interface PreviewPlayerProps {
  videoUrls: string[];
  clipMetadatas: VideoMetadata[];
  clipOffsetsSec: number[];
  metadata: VideoMetadata;
  edl: EditDecisionList;
  rawPcm: Float32Array;
  editedPcm: Float32Array;
  sampleRate: number;
  onAddZoomTarget?: (target: ZoomTargetCue) => void;
  onRemoveZoomTarget?: (id: string) => void;
}

export const PreviewPlayer: React.FC<PreviewPlayerProps> = ({
  videoUrls,
  clipMetadatas,
  clipOffsetsSec,
  metadata,
  edl,
  rawPcm,
  editedPcm,
  sampleRate,
  onAddZoomTarget,
  onRemoveZoomTarget,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);
  const brollVideoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioBufferRef = useRef<AudioBuffer | null>(null);
  const rawAudioBufferRef = useRef<AudioBuffer | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const rafRef = useRef<number | null>(null);

  const playStartAudioTimeRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const lastSegmentIdxRef = useRef<number>(-1);
  const activeClipIdxRef = useRef<number>(-1);
  const isPlayingRef = useRef<boolean>(false);
  const currentTimeRef = useRef<number>(0);
  const lastUiSyncMsRef = useRef<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [compareRaw, setCompareRaw] = useState(false);
  const [zoomPickMode, setZoomPickMode] = useState(false);
  const [pickZoomLevel, setPickZoomLevel] = useState<number>(1.75);
  const [hoverInfo, setHoverInfo] = useState<{
    percent: number;
    timeSec: number;
    label?: string;
  } | null>(null);
  const compareRawRef = useRef(false);

  const videoReady = readyCount >= Math.max(1, videoUrls.length);

  useEffect(() => {
    compareRawRef.current = compareRaw;
  }, [compareRaw]);

  const outputDims = useMemo(
    () =>
      computeOutputDimensions(
        metadata.width,
        metadata.height,
        edl.aspectRatio,
        720
      ),
    [metadata.width, metadata.height, edl.aspectRatio]
  );

  // Build Web Audio buffer for enhanced+mixed audio; raw A/B buffer is built lazily on first toggle
  useEffect(() => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx({ sampleRate });
    const gain = ctx.createGain();
    gain.connect(ctx.destination);

    audioCtxRef.current = ctx;
    gainNodeRef.current = gain;
    audioBufferRef.current = createAudioBufferFromPcm(ctx, editedPcm, sampleRate);
    rawAudioBufferRef.current = null;

    return () => {
      try {
        audioSourceRef.current?.stop();
      } catch {
        // ignore
      }
      void ctx.close();
      audioCtxRef.current = null;
      audioBufferRef.current = null;
      rawAudioBufferRef.current = null;
    };
  }, [editedPcm, sampleRate]);

  // Invalidate cached raw A/B buffer when segments or raw PCM change
  useEffect(() => {
    rawAudioBufferRef.current = null;
  }, [rawPcm, edl.segments, clipOffsetsSec]);

  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = isMuted ? 0 : 1;
    }
  }, [isMuted]);

  const renderFrameAt = useCallback(
    (outputTimeSec: number, forceSeek = false) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      const mapped = mapOutputTimeToSource(edl, outputTimeSec);
      if (!mapped) return;

      const seg = mapped.segment;
      const isRaw = compareRawRef.current;

      // 1. Channel Intro Full-Screen Animation
      if (seg.kind === 'intro') {
        if (activeClipIdxRef.current >= 0) {
          videoRefs.current[activeClipIdxRef.current]?.pause();
          activeClipIdxRef.current = -1;
        }
        renderChannelIntroFrame(
          ctx,
          edl.directorSettings.channelBranding,
          mapped.segmentProgress,
          canvas.width,
          canvas.height
        );
        return;
      }

      // 2. Chapter Part Divider Full-Screen Card
      if (seg.kind === 'chapter') {
        if (activeClipIdxRef.current >= 0) {
          videoRefs.current[activeClipIdxRef.current]?.pause();
          activeClipIdxRef.current = -1;
        }
        renderChapterCardFrame(
          ctx,
          seg.cardSubtitle ?? '',
          seg.cardTitle ?? '',
          mapped.segmentProgress,
          canvas.width,
          canvas.height
        );
        return;
      }

      // 2b. Animated Brand Outro Card
      if (seg.kind === 'outro') {
        if (activeClipIdxRef.current >= 0) {
          videoRefs.current[activeClipIdxRef.current]?.pause();
          activeClipIdxRef.current = -1;
        }
        renderChannelOutroFrame(
          ctx,
          edl.directorSettings.channelBranding,
          mapped.segmentProgress,
          canvas.width,
          canvas.height
        );
        return;
      }

      // 3. Video Segment (supports multi-clip merging via clipIndex)
      const clipIdx = seg.clipIndex ?? 0;
      const video = videoRefs.current[clipIdx];
      const clipMeta = clipMetadatas[clipIdx] ?? metadata;
      if (!video) return;

      if (activeClipIdxRef.current !== clipIdx) {
        if (activeClipIdxRef.current >= 0) {
          videoRefs.current[activeClipIdxRef.current]?.pause();
        }
        activeClipIdxRef.current = clipIdx;
        if (isPlayingRef.current) {
          video.play().catch(() => {});
        }
      }

      const segmentChanged = mapped.segmentIndex !== lastSegmentIdxRef.current;
      const drift = Math.abs(video.currentTime - mapped.sourceTime);

      if (forceSeek || segmentChanged || drift > 0.18) {
        video.currentTime = mapped.sourceTime;
        lastSegmentIdxRef.current = mapped.segmentIndex;
      }

      if (video.readyState >= 2) {
        const settings = edl.directorSettings;
        const useSmartReframe =
          !isRaw &&
          clipIdx === 0 &&
          edl.aspectRatio !== 'original' &&
          (edl.reframeTrack?.length ?? 0) > 0;
        const baseFocus = useSmartReframe
          ? evaluateReframeAtSourceTime(edl.reframeTrack, mapped.sourceTime)
          : { focusX: 0.5, focusY: 0.5 };

        const camera = isRaw
          ? { zoom: 1.0, focusX: 0.5, focusY: 0.5, activeTargetId: null }
          : evaluateFocalZoomAtTime(
              settings?.zoomTargets,
              edl.zoomCues,
              outputTimeSec,
              baseFocus
            );

        const colorFilter = isRaw
          ? 'none'
          : getCanvasColorFilter(settings?.colorGrade ?? 'natural');

        if (!isRaw && settings?.screenStudio?.enabled) {
          drawScreenStudioFrame(
            ctx,
            video,
            clipMeta.width,
            clipMeta.height,
            canvas.width,
            canvas.height,
            settings.screenStudio,
            camera.zoom,
            camera.focusX,
            camera.focusY,
            colorFilter
          );
        } else {
          if (colorFilter !== 'none') ctx.filter = colorFilter;
          drawCompositedFrame(
            ctx,
            video,
            clipMeta.width,
            clipMeta.height,
            canvas.width,
            canvas.height,
            camera.zoom,
            camera.focusX,
            camera.focusY
          );
          if (colorFilter !== 'none') ctx.filter = 'none';
        }

        if (!isRaw) {
          renderBRollOverlay(
            ctx,
            edl.brollCues,
            settings?.brollEnabled ?? true,
            outputTimeSec,
            canvas.width,
            canvas.height,
            (assetId, localSec) => {
              const bvid = brollVideoRefs.current.get(assetId);
              if (!bvid) return null;
              const targetT = localSec % Math.max(0.5, bvid.duration || 5);
              if (Math.abs(bvid.currentTime - targetT) > 0.25) {
                bvid.currentTime = targetT;
              }
              return bvid;
            }
          );

          renderVisualEffectsAndTransitions(
            ctx,
            settings?.colorGrade ?? 'natural',
            edl.transitions ?? [],
            settings?.transitionsEnabled ?? true,
            outputTimeSec,
            canvas.width,
            canvas.height
          );

          renderMotionGraphics(
            ctx,
            edl.motionGraphics ?? [],
            settings?.motionGraphicsEnabled ?? true,
            settings?.progressBarEnabled ?? true,
            outputTimeSec,
            edl.outputDurationSec,
            canvas.width,
            canvas.height
          );

          renderBrandWatermark(
            ctx,
            settings.channelBranding,
            canvas.width,
            canvas.height
          );

          if (settings?.captionsEnabled !== false) {
            renderAnimatedCaptions(
              ctx,
              edl.captions,
              edl.captionStyle,
              outputTimeSec,
              canvas.width,
              canvas.height,
              settings?.captionScale ?? 1.0,
              settings?.captionPosition ?? 'lower'
            );
          }
        }
      }
    },
    [clipMetadatas, edl, metadata]
  );

  const stopPlayback = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    try {
      audioSourceRef.current?.stop();
    } catch {
      // ignore
    }
    audioSourceRef.current = null;
    videoRefs.current.forEach((v) => v?.pause());
    activeClipIdxRef.current = -1;
  }, []);

  const startPlayback = useCallback(
    async (startOffsetSec: number, useRawOverride?: boolean) => {
      const ctx = audioCtxRef.current;
      const useRaw = useRawOverride ?? compareRawRef.current;
      if (useRaw && ctx && !rawAudioBufferRef.current) {
        const splicedRaw = spliceEditedAudio(
          rawPcm,
          sampleRate,
          edl.segments,
          clipOffsetsSec
        );
        rawAudioBufferRef.current = createAudioBufferFromPcm(
          ctx,
          splicedRaw,
          sampleRate
        );
      }
      const buffer = useRaw
        ? rawAudioBufferRef.current ?? audioBufferRef.current
        : audioBufferRef.current;
      const gain = gainNodeRef.current;
      if (!ctx || !buffer || !gain) return;

      stopPlayback();

      const clampedStart =
        startOffsetSec >= edl.outputDurationSec - 0.05 ? 0 : startOffsetSec;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      source.start(0, clampedStart);

      audioSourceRef.current = source;
      playStartAudioTimeRef.current = ctx.currentTime;
      playStartOffsetRef.current = clampedStart;
      currentTimeRef.current = clampedStart;
      lastUiSyncMsRef.current = performance.now();
      lastSegmentIdxRef.current = -1;
      isPlayingRef.current = true;
      setIsPlaying(true);
      setCurrentTime(clampedStart);

      const mapped = mapOutputTimeToSource(edl, clampedStart);
      if (mapped && (!mapped.segment.kind || mapped.segment.kind === 'video')) {
        const ci = mapped.segment.clipIndex ?? 0;
        const vid = videoRefs.current[ci];
        if (vid) {
          vid.currentTime = mapped.sourceTime;
          activeClipIdxRef.current = ci;
          vid.play().catch(() => {});
        }
      }

      const tick = (nowMs: number) => {
        if (!isPlayingRef.current || !audioCtxRef.current) return;
        const elapsed =
          audioCtxRef.current.currentTime - playStartAudioTimeRef.current;
        const nextTime = playStartOffsetRef.current + elapsed;

        if (nextTime >= edl.outputDurationSec) {
          currentTimeRef.current = edl.outputDurationSec;
          setCurrentTime(edl.outputDurationSec);
          stopPlayback();
          return;
        }

        currentTimeRef.current = nextTime;
        // Render canvas at full 60fps, throttle React UI scrubber re-renders to ~15fps
        if (nowMs - lastUiSyncMsRef.current >= 66) {
          lastUiSyncMsRef.current = nowMs;
          setCurrentTime(nextTime);
        }
        renderFrameAt(nextTime, false);
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [clipOffsetsSec, edl, rawPcm, renderFrameAt, sampleRate, stopPlayback]
  );

  useEffect(() => {
    void Promise.all([
      preloadBrandLogoImage(edl.directorSettings?.channelBranding?.logoDataUrl),
      preloadBRollImages(edl.brollCues ?? []),
    ]).then(() => {
      renderFrameAt(currentTimeRef.current, true);
    });
  }, [videoReady, edl, compareRaw, renderFrameAt]);

  // Keyboard shortcuts (reads currentTimeRef so listener never re-binds during playback)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlayingRef.current) {
          setCurrentTime(currentTimeRef.current);
          stopPlayback();
        } else {
          void startPlayback(currentTimeRef.current);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        setIsMuted((m) => !m);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const next = Math.min(edl.outputDurationSec, currentTimeRef.current + 5);
        currentTimeRef.current = next;
        setCurrentTime(next);
        if (isPlayingRef.current) void startPlayback(next);
        else renderFrameAt(next, true);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const prev = Math.max(0, currentTimeRef.current - 5);
        currentTimeRef.current = prev;
        setCurrentTime(prev);
        if (isPlayingRef.current) void startPlayback(prev);
        else renderFrameAt(prev, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [edl.outputDurationSec, renderFrameAt, startPlayback, stopPlayback]);

  useEffect(() => {
    return () => stopPlayback();
  }, [stopPlayback]);

  const handleTogglePlay = () => {
    if (isPlaying) {
      setCurrentTime(currentTimeRef.current);
      stopPlayback();
    } else {
      void startPlayback(currentTimeRef.current);
    }
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const t = parseFloat(e.target.value);
    currentTimeRef.current = t;
    setCurrentTime(t);
    if (isPlaying) void startPlayback(t);
    else renderFrameAt(t, true);
  };

  const handleRestart = () => {
    currentTimeRef.current = 0;
    setCurrentTime(0);
    void startPlayback(0);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!zoomPickMode || !onAddZoomTarget) {
      handleTogglePlay();
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width;
    const clickY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height;

    let normX = clickX / canvas.width;
    let normY = clickY / canvas.height;

    // Map cleanly inside Screen Studio window rect if active
    const studio = edl.directorSettings?.screenStudio;
    if (studio?.enabled) {
      const scaleFactor = Math.min(canvas.width, canvas.height) / 1080;
      const chromeH = studio.windowChrome
        ? Math.max(22, Math.round(32 * scaleFactor))
        : 0;
      const win = computeScreenStudioWindowRect(
        metadata.width,
        metadata.height,
        canvas.width,
        canvas.height,
        studio.paddingRatio,
        chromeH
      );
      normX = (clickX - win.x) / Math.max(1, win.w);
      normY = (clickY - win.videoY) / Math.max(1, win.videoH);
    }

    const focusX = Math.max(0.08, Math.min(0.92, Math.round(normX * 1000) / 1000));
    const focusY = Math.max(0.08, Math.min(0.92, Math.round(normY * 1000) / 1000));
    const start = Math.round(currentTime * 100) / 100;
    const end = Math.min(edl.outputDurationSec, Math.round((start + 3.4) * 100) / 100);

    onAddZoomTarget({
      id: `zt-${Date.now()}`,
      outputStart: start,
      outputEnd: Math.max(start + 1.0, end),
      focusX,
      focusY,
      zoom: pickZoomLevel,
    });
    setZoomPickMode(false);
  };

  const progressPct =
    edl.outputDurationSec > 0
      ? Math.min(100, (currentTime / edl.outputDurationSec) * 100)
      : 0;

  return (
    <div className="flex flex-col items-center w-full">
      {/* Hidden source video elements for all merged clips */}
      {videoUrls.map((url, idx) => (
        <video
          key={url}
          ref={(el) => {
            videoRefs.current[idx] = el;
          }}
          src={url}
          muted
          playsInline
          preload="auto"
          onLoadedData={() => setReadyCount((c) => c + 1)}
          onSeeked={() => {
            if (!isPlayingRef.current) {
              renderFrameAt(currentTime, false);
            }
          }}
          className="hidden"
        />
      ))}

      {/* Hidden B-Roll video elements */}
      {(edl.brollCues ?? [])
        .filter((c) => c.assetKind === 'video')
        .map((c) => (
          <video
            key={c.assetId}
            ref={(el) => {
              if (el) brollVideoRefs.current.set(c.assetId, el);
              else brollVideoRefs.current.delete(c.assetId);
            }}
            src={c.assetUrl}
            muted
            loop
            playsInline
            preload="auto"
            className="hidden"
          />
        ))}

      {/* Preview Canvas Frame */}
      <div className="relative w-full flex justify-center bg-zinc-900/80 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
        <canvas
          ref={canvasRef}
          width={outputDims.width}
          height={outputDims.height}
          onClick={handleCanvasClick}
          className={`max-h-[58vh] w-auto object-contain select-none ${
            zoomPickMode ? 'cursor-crosshair ring-2 ring-sky-400' : 'cursor-pointer'
          }`}
        />

        {zoomPickMode && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-sky-500/95 text-zinc-950 text-xs font-bold shadow-lg pointer-events-none flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5" />
            Click anywhere on screen to zoom {pickZoomLevel}x at {formatTime(currentTime)}
          </div>
        )}

        <div className="absolute top-3 left-3 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-950/80 backdrop-blur-md border border-zinc-800 text-xs font-medium text-zinc-200">
          <Sparkles className="w-3.5 h-3.5 text-violet-400" />
          <span>
            {compareRaw
              ? 'Raw Audio & Visuals (Before)'
              : `Live Edited Preview • v${edl.version}`}
          </span>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const nextRaw = !compareRaw;
            compareRawRef.current = nextRaw;
            setCompareRaw(nextRaw);
            if (isPlayingRef.current) {
              void startPlayback(currentTime, nextRaw);
            } else {
              renderFrameAt(currentTime, true);
            }
          }}
          className={`absolute top-3 right-3 px-2.5 py-1 rounded-full backdrop-blur-md border text-xs font-medium transition-colors ${
            compareRaw
              ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
              : 'bg-zinc-950/80 border-zinc-800 text-zinc-300 hover:border-zinc-600'
          }`}
          title="Compare raw unedited audio & visuals against the AI edit"
        >
          {compareRaw ? 'Show Edited' : 'Compare Raw (A/B)'}
        </button>

        {!isPlaying && !zoomPickMode && (
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label="Play preview"
            className="absolute inset-0 flex items-center justify-center bg-black/20 hover:bg-black/30 transition-colors"
          >
            <div className="w-16 h-16 rounded-full bg-violet-600/90 hover:bg-violet-500 text-white flex items-center justify-center shadow-lg shadow-violet-950/50 transition-transform hover:scale-105">
              <Play className="w-7 h-7 fill-current ml-0.5" />
            </div>
          </button>
        )}
      </div>

      {/* Playback Controls Bar */}
      <div className="w-full mt-3 px-4 py-3 rounded-xl bg-zinc-900/90 border border-zinc-800 flex flex-col gap-2">
        <div
          className="relative flex items-center py-1.5"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(
              0,
              Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
            );
            const timeSec = ratio * (edl.outputDurationSec || 0);
            const tolerance = Math.max(1.2, (edl.outputDurationSec || 10) * 0.015);

            // Check if hovering near a Chapter or Zoom Target marker for rich tooltip
            const nearChapter = edl.segments.find(
              (s) =>
                s.kind === 'chapter' &&
                Math.abs(s.outputStart - timeSec) <= tolerance
            );
            const nearZoom = (edl.directorSettings?.zoomTargets ?? []).find(
              (z) => Math.abs(z.outputStart - timeSec) <= tolerance
            );

            let label: string | undefined;
            if (nearChapter) {
              const rawTag =
                typeof nearChapter.rawChapterTimeSec === 'number'
                  ? ` (raw ${formatTime(nearChapter.rawChapterTimeSec)})`
                  : '';
              label = `${nearChapter.cardSubtitle}: ${nearChapter.cardTitle}${rawTag}`;
            } else if (nearZoom) {
              label = `Zoom ${nearZoom.zoom}x`;
            }

            setHoverInfo({ percent: ratio * 100, timeSec, label });
          }}
          onMouseLeave={() => setHoverInfo(null)}
        >
          {/* Floating Hover Timestamp Tooltip */}
          {hoverInfo && (
            <div
              className="absolute -top-9 -translate-x-1/2 px-2.5 py-1 rounded-lg bg-zinc-950/95 border border-zinc-700 text-[11px] font-mono text-white shadow-xl whitespace-nowrap pointer-events-none z-20"
              style={{
                left: `${Math.max(5, Math.min(95, hoverInfo.percent))}%`,
              }}
            >
              <span className="font-bold text-violet-300">
                {formatTime(hoverInfo.timeSec)}
              </span>
              {hoverInfo.label && (
                <span className="ml-1.5 font-sans text-zinc-300">
                  • {hoverInfo.label}
                </span>
              )}
            </div>
          )}

          <div className="relative w-full h-2.5 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 bg-gradient-to-r from-violet-500 to-fuchsia-500 rounded-full"
              style={{ width: `${progressPct}%` }}
            />
            {hoverInfo && (
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-white/90 pointer-events-none z-10"
                style={{ left: `${hoverInfo.percent}%` }}
              />
            )}
            {edl.segments.map((seg) => {
              const leftPct =
                edl.outputDurationSec > 0
                  ? (seg.outputStart / edl.outputDurationSec) * 100
                  : 0;
              const isChapter = seg.kind === 'chapter';
              return (
                <div
                  key={seg.id}
                  className={
                    isChapter
                      ? 'absolute top-0 bottom-0 w-1 bg-amber-400'
                      : 'absolute top-0 bottom-0 w-0.5 bg-zinc-950/80'
                  }
                  style={{ left: `${leftPct}%` }}
                />
              );
            })}
            {(edl.directorSettings?.zoomTargets ?? []).map((zt) => {
              const leftPct =
                edl.outputDurationSec > 0
                  ? (zt.outputStart / edl.outputDurationSec) * 100
                  : 0;
              return (
                <div
                  key={zt.id}
                  className="absolute top-0 bottom-0 w-1.5 bg-sky-400"
                  style={{ left: `${leftPct}%` }}
                />
              );
            })}
          </div>
          <input
            type="range"
            min={0}
            max={edl.outputDurationSec || 1}
            step={0.05}
            value={currentTime}
            onChange={handleScrub}
            aria-label="Seek timeline"
            className="absolute inset-0 w-full opacity-0 cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between text-sm">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePlay}
              className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition-colors"
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={handleRestart}
              className="p-2 rounded-lg bg-zinc-800/60 hover:bg-zinc-700 text-zinc-300 transition-colors"
              title="Restart"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <span className="ml-1 font-mono text-xs text-zinc-300">
              {formatTime(currentTime)}{' '}
              <span className="text-zinc-500">
                / {formatTime(edl.outputDurationSec)}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {onAddZoomTarget && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (isPlaying) stopPlayback();
                    setZoomPickMode((m) => !m);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    zoomPickMode
                      ? 'bg-sky-500 border-sky-400 text-zinc-950'
                      : 'bg-zinc-950 hover:bg-zinc-800 border-zinc-700 text-sky-300'
                  }`}
                  title="Pause and click anywhere on the screen to smoothly zoom into that exact spot"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  {zoomPickMode ? 'Click Screen...' : 'Click-to-Zoom'}
                </button>
                <select
                  aria-label="Click zoom level"
                  value={pickZoomLevel}
                  onChange={(e) => setPickZoomLevel(parseFloat(e.target.value))}
                  className="px-1.5 py-1.5 rounded-lg text-[11px] bg-zinc-950 border border-zinc-800 text-zinc-300 outline-none"
                >
                  <option value={1.5}>1.5x</option>
                  <option value={1.75}>1.75x</option>
                  <option value={2.0}>2.0x</option>
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              className="p-2 rounded-lg bg-zinc-800/60 hover:bg-zinc-700 text-zinc-300 transition-colors"
              title={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted ? (
                <VolumeX className="w-4 h-4 text-rose-400" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Placed Click-to-Zoom Targets Strip */}
        {(edl.directorSettings?.zoomTargets?.length ?? 0) > 0 && (
          <div className="pt-2 border-t border-zinc-800/80 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-sky-300 font-medium mr-1">
              Zoom Targets:
            </span>
            {edl.directorSettings.zoomTargets.map((zt) => (
              <div
                key={zt.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-200"
              >
                <button
                  type="button"
                  onClick={() => {
                    setCurrentTime(zt.outputStart + 0.8);
                    renderFrameAt(zt.outputStart + 0.8, true);
                  }}
                  className="hover:underline font-mono"
                >
                  {formatTime(zt.outputStart)} ({zt.zoom}x)
                </button>
                {onRemoveZoomTarget && (
                  <button
                    type="button"
                    onClick={() => onRemoveZoomTarget(zt.id)}
                    className="text-sky-400 hover:text-rose-400"
                    title="Remove zoom target"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
