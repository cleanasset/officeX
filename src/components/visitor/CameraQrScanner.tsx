"use client";

import React, { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { Camera, X, AlertCircle } from "lucide-react";

/**
 * Universal in-browser camera QR scanner powered by jsQR + Canvas.
 * Works across Windows Chrome/Edge, macOS, Firefox, Android Chrome, and iOS Safari (HTTPS or localhost).
 */
export function CameraQrScanner({
  title = "Point Camera at Visitor QR Code",
  onDecoded,
  onClose,
}: {
  title?: string;
  onDecoded: (rawText: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [camError, setCamError] = useState<string>("");
  const [statusText, setStatusText] = useState<string>("Starting camera...");

  useEffect(() => {
    let cancelled = false;

    const cleanup = () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };

    async function startCamera() {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCamError(
          "Camera API unavailable in this browser context. Use HTTPS or localhost, or scan with a USB QR gun / enter Pass # manually."
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setStatusText("Scanning live camera feed...");

        timerRef.current = setInterval(() => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0) return;

          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;

          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: "attemptBoth",
          });

          if (code?.data) {
            const raw = code.data.trim();
            if (raw) {
              cleanup();
              onDecoded(raw);
            }
          }
        }, 180);
      } catch (err: any) {
        if (!cancelled) {
          setCamError(
            err?.name === "NotAllowedError"
              ? "Camera permission denied. Allow camera access in browser settings or enter Pass # / Mobile manually."
              : "Could not access camera. Check webcam connection or enter Pass # / Mobile manually."
          );
        }
      }
    }

    void startCamera();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [onDecoded]);

  return (
    <div className="p-4 rounded-2xl bg-slate-50 border border-teal-200 space-y-2.5">
      <div className="flex items-center justify-between text-xs font-bold text-slate-900">
        <div className="flex items-center gap-2">
          <Camera className="w-4 h-4 text-[#0D7B6C]" />
          <span>{title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {camError ? (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>{camError}</span>
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-xl bg-slate-900">
          <video ref={videoRef} autoPlay playsInline muted className="w-full max-h-60 object-cover" />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="w-44 h-44 border-2 border-[#14b8a6] rounded-2xl shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
          </div>
          <div className="absolute bottom-2 left-2 right-2 text-center">
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-slate-900/75 text-white text-[11px] font-medium">
              {statusText}
            </span>
          </div>
        </div>
      )}

      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
}
