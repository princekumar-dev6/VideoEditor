import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, Download, Sparkles, Loader2 } from 'lucide-react';
import type { ChannelBranding, TranscriptData } from '../types/edl';
import {
  extractTopThumbnailFrames,
  renderThumbnailToCanvas,
  suggestThumbnailHeadlines,
  THUMBNAIL_TEMPLATES,
  type ThumbnailFormat,
  type ThumbnailFrameCandidate,
  type ThumbnailTemplate,
} from '../engine/thumbnailGenerator';
import { preloadBrandLogoImage } from '../engine/brandKitStore';
import { formatTime } from '../engine/edlUtils';

interface ThumbnailGeneratorPanelProps {
  videoUrl: string;
  durationSec: number;
  fileName: string;
  transcript: TranscriptData | null;
  branding: ChannelBranding;
}

export const ThumbnailGeneratorPanel: React.FC<ThumbnailGeneratorPanelProps> = ({
  videoUrl,
  durationSec,
  fileName,
  transcript,
  branding,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const suggestions = useMemo(
    () => suggestThumbnailHeadlines(transcript, fileName),
    [transcript, fileName]
  );

  const [candidates, setCandidates] = useState<ThumbnailFrameCandidate[]>([]);
  const [selectedFrameId, setSelectedFrameId] = useState<string>('');
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [headline, setHeadline] = useState<string>(suggestions[0] ?? 'WATCH THIS');
  const [badgeText, setBadgeText] = useState<string>('FREE');
  const [template, setTemplate] = useState<ThumbnailTemplate>('bold-impact');
  const [format, setFormat] = useState<ThumbnailFormat>('16:9');

  const selectedFrame =
    candidates.find((c) => c.id === selectedFrameId) ?? candidates[0] ?? null;

  const handleScanSharpFrames = async () => {
    setIsScanning(true);
    try {
      const top = await extractTopThumbnailFrames(videoUrl, durationSec, 4);
      setCandidates(top);
      if (top[0]) setSelectedFrameId(top[0].id);
    } finally {
      setIsScanning(false);
    }
  };

  // Re-render high-res thumbnail canvas whenever frame/text/template/format changes
  useEffect(() => {
    if (!selectedFrame || !canvasRef.current) return;
    let cancelled = false;

    const img = new Image();
    img.onload = async () => {
      if (cancelled || !canvasRef.current) return;
      await preloadBrandLogoImage(branding.logoDataUrl);
      if (cancelled || !canvasRef.current) return;
      renderThumbnailToCanvas(canvasRef.current, {
        frameImage: img,
        headline,
        badgeText,
        template,
        format,
        branding,
      });
    };
    img.src = selectedFrame.dataUrl;

    return () => {
      cancelled = true;
    };
  }, [selectedFrame, headline, badgeText, template, format, branding]);

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    const clean = fileName.replace(/\.[^.]+$/, '');
    a.download = `${clean}-thumbnail-${format === '16:9' ? '1280x720' : '1080x1920'}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="p-5 rounded-2xl bg-zinc-900/70 border border-zinc-800 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-500 to-violet-600 flex items-center justify-center">
            <ImageIcon className="w-4 h-4 text-white" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              AI Thumbnail Generator (YouTube 1280×720 &amp; Reels 1080×1920)
            </h3>
            <p className="text-[11px] text-zinc-400">
              Auto-picks the sharpest frames via Laplacian edge scoring + bold
              high-CTR typography
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={isScanning}
          onClick={handleScanSharpFrames}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-sky-600 to-violet-600 hover:from-sky-500 hover:to-violet-500 disabled:opacity-50 text-white transition-all"
        >
          {isScanning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          {isScanning
            ? 'Scanning Sharpest Frames...'
            : candidates.length > 0
              ? 'Re-Scan Frames'
              : 'Generate AI Thumbnails'}
        </button>
      </div>

      {candidates.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          {/* Live High-Res Thumbnail Preview */}
          <div className="flex flex-col items-center gap-3">
            <div className="w-full rounded-xl overflow-hidden bg-black border border-zinc-800 flex justify-center">
              <canvas
                ref={canvasRef}
                className="max-h-72 w-auto object-contain"
              />
            </div>

            {/* Top 4 Sharpest Candidate Frame Picker */}
            <div className="w-full grid grid-cols-4 gap-2">
              {candidates.map((c) => {
                const active = c.id === selectedFrame?.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedFrameId(c.id)}
                    className={`relative rounded-lg overflow-hidden border-2 transition-all ${
                      active
                        ? 'border-sky-400 scale-[1.02]'
                        : 'border-zinc-800 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={c.dataUrl}
                      alt={`Frame at ${formatTime(c.sourceTime)}`}
                      className="w-full h-14 object-cover"
                    />
                    <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[9px] font-mono text-zinc-200">
                      {formatTime(c.sourceTime)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Controls */}
          <div className="flex flex-col justify-between gap-3">
            <div className="space-y-3">
              {/* Format & Template */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFormat('16:9')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                    format === '16:9'
                      ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  16:9 YouTube (1280×720)
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('9:16')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                    format === '9:16'
                      ? 'bg-fuchsia-500/20 border-fuchsia-400 text-fuchsia-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  9:16 Reels Cover (1080×1920)
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {THUMBNAIL_TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTemplate(t.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border ${
                      template === t.id
                        ? 'bg-violet-600/20 border-violet-500 text-violet-200'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Headline + AI Suggestions */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Headline Text
                </label>
                <input
                  type="text"
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                  placeholder="Enter punchy thumbnail headline..."
                  className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-sky-400 text-xs text-zinc-100 outline-none"
                />
                <div className="flex flex-wrap gap-1">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setHeadline(s)}
                      className="px-2 py-0.5 rounded bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-[10px] text-zinc-400 hover:text-zinc-200 truncate max-w-[200px]"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              {/* Badge Text */}
              <div className="space-y-1">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  Top Sticker Badge (Optional)
                </label>
                <input
                  type="text"
                  value={badgeText}
                  onChange={(e) => setBadgeText(e.target.value)}
                  placeholder="e.g. FREE, 2026, PRO TIP"
                  className="w-full px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 focus:border-violet-500 text-xs text-zinc-100 outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadPng}
              className="w-full py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white inline-flex items-center justify-center gap-2 transition-all shadow-md"
            >
              <Download className="w-4 h-4" />
              Download Thumbnail PNG (
              {format === '16:9' ? '1280×720' : '1080×1920'})
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
