import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Play, Pause, RotateCcw, Volume2, VolumeX, Sparkles } from 'lucide-react';
import type { EditDecisionList, VideoMetadata } from '../types/edl';
import {
  computeOutputDimensions,
  drawCompositedFrame,
  formatTime,
  mapOutputTimeToSource,
} from '../engine/edlUtils';
import { createAudioBufferFromPcm } from '../engine/audioExtractor';
import { spliceEditedAudio } from '../engine/audioDsp';
import { evaluateZoomAtTime } from '../engine/aiDirector';
import { renderAnimatedCaptions } from '../engine/captionRenderer';
import { renderMotionGraphics } from '../engine/motionGraphics';
import {
  getCanvasColorFilter,
  renderVisualEffectsAndTransitions,
} from '../engine/visualEffects';
import { evaluateReframeAtSourceTime } from '../engine/smartReframe';
import {
  renderBrandWatermark,
  renderChannelIntroFrame,
  renderChannelOutroFrame,
  renderChapterCardFrame,
} from '../engine/introAndChapterRenderer';
import { preloadBrandLogoImage } from '../engine/brandKitStore';

interface PreviewPlayerProps {
  videoUrls: string[];
  clipMetadatas: VideoMetadata[];
  clipOffsetsSec: number[];
  metadata: VideoMetadata;
  edl: EditDecisionList;
  rawPcm: Float32Array;
  editedPcm: Float32Array;
  sampleRate: number;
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
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);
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

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [compareRaw, setCompareRaw] = useState(false);
  const compareRawRef = useRef(false);

  const videoReady = readyCount >= Math.max(1, videoUrls.length);

  useEffect(() => {
    compareRawRef.current = compareRaw;
  }, [compareRaw]);

  const outputDims = computeOutputDimensions(
    metadata.width,
    metadata.height,
    edl.aspectRatio,
    720
  );

  // Build Web Audio buffers (enhanced+mixed AND raw uncleaned for A/B comparison)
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
  }, [editedPcm, rawPcm, edl.segments, clipOffsetsSec, sampleRate]);

  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = isMuted ? 0 : 1;
    }
  }, [isMuted]);

  const renderFrameAt = useCallback(
    (outputTimeSec: number, forceSeek = false) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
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

      const zoom =
        !isRaw && edl.zoomCues.length > 0
          ? evaluateZoomAtTime(edl.zoomCues, outputTimeSec)
          : 1.0;

      if (video.readyState >= 2) {
        const settings = edl.directorSettings;
        const useSmartReframe =
          !isRaw &&
          clipIdx === 0 &&
          edl.aspectRatio !== 'original' &&
          (edl.reframeTrack?.length ?? 0) > 0;
        const focus = useSmartReframe
          ? evaluateReframeAtSourceTime(edl.reframeTrack, mapped.sourceTime)
          : { focusX: 0.5, focusY: 0.5 };

        ctx.filter = isRaw
          ? 'none'
          : getCanvasColorFilter(settings?.colorGrade ?? 'natural');
        drawCompositedFrame(
          ctx,
          video,
          clipMeta.width,
          clipMeta.height,
          canvas.width,
          canvas.height,
          zoom,
          focus.focusX,
          focus.focusY
        );
        ctx.filter = 'none';

        if (!isRaw) {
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
      lastSegmentIdxRef.current = -1;
      isPlayingRef.current = true;
      setIsPlaying(true);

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

      const tick = () => {
        if (!isPlayingRef.current || !audioCtxRef.current) return;
        const elapsed =
          audioCtxRef.current.currentTime - playStartAudioTimeRef.current;
        const nextTime = playStartOffsetRef.current + elapsed;

        if (nextTime >= edl.outputDurationSec) {
          setCurrentTime(edl.outputDurationSec);
          stopPlayback();
          return;
        }

        setCurrentTime(nextTime);
        renderFrameAt(nextTime, false);
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [edl, renderFrameAt, stopPlayback]
  );

  useEffect(() => {
    void preloadBrandLogoImage(
      edl.directorSettings?.channelBranding?.logoDataUrl
    ).then(() => {
      renderFrameAt(currentTime, true);
    });
  }, [
    videoReady,
    edl,
    compareRaw,
    renderFrameAt,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlayingRef.current) {
          stopPlayback();
        } else {
          void startPlayback(currentTime);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        setIsMuted((m) => !m);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const next = Math.min(edl.outputDurationSec, currentTime + 5);
        setCurrentTime(next);
        if (isPlayingRef.current) void startPlayback(next);
        else renderFrameAt(next, true);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const prev = Math.max(0, currentTime - 5);
        setCurrentTime(prev);
        if (isPlayingRef.current) void startPlayback(prev);
        else renderFrameAt(prev, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentTime,
    edl.outputDurationSec,
    renderFrameAt,
    startPlayback,
    stopPlayback,
  ]);

  useEffect(() => {
    return () => stopPlayback();
  }, [stopPlayback]);

  const handleTogglePlay = () => {
    if (isPlaying) stopPlayback();
    else void startPlayback(currentTime);
  };

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const t = parseFloat(e.target.value);
    setCurrentTime(t);
    if (isPlaying) void startPlayback(t);
    else renderFrameAt(t, true);
  };

  const handleRestart = () => {
    setCurrentTime(0);
    void startPlayback(0);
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

      {/* Preview Canvas Frame */}
      <div className="relative w-full flex justify-center bg-zinc-900/80 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl">
        <canvas
          ref={canvasRef}
          width={outputDims.width}
          height={outputDims.height}
          onClick={handleTogglePlay}
          className="max-h-[58vh] w-auto object-contain cursor-pointer select-none"
        />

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

        {!isPlaying && (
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
        <div className="relative flex items-center">
          <div className="relative w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 bg-gradient-to-r from-violet-500 to-fuchsia-500 rounded-full"
              style={{ width: `${progressPct}%` }}
            />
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
                  title={
                    isChapter
                      ? `${seg.cardSubtitle}: ${seg.cardTitle}`
                      : `Cut at ${formatTime(seg.outputStart)}`
                  }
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

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-xs text-zinc-400">
              {videoUrls.length > 1 ? `${videoUrls.length} merged clips • ` : ''}
              {edl.segments.filter((s) => s.kind === 'chapter').length} parts •
              Enhanced Audio
            </span>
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
      </div>
    </div>
  );
};
