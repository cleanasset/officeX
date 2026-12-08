"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { QrCode } from "lucide-react";

export async function downloadQrPng(value: string, filename = "officex-visitor-qr.png") {
  if (!value) return;
  const dataUrl = await QRCode.toDataURL(value, {
    width: 512,
    margin: 2,
    color: { dark: "#0f172a", light: "#ffffff" },
  });
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename.endsWith(".png") ? filename : `${filename}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function QrCodeImage({
  value,
  alt = "Visitor QR Pass",
  size = 180,
  className = "w-full h-full object-contain",
}: {
  value: string;
  alt?: string;
  size?: number;
  className?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    if (!value) {
      setDataUrl("");
      return;
    }
    QRCode.toDataURL(value, {
      width: size,
      margin: 1,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return <QrCode className="w-full h-full text-slate-900" />;
  }

  return <img src={dataUrl} alt={alt} className={className} />;
}
