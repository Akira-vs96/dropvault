"use client";

import * as React from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Check, Copy, Download, QrCode, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

interface QrModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  url: string;
  subtitle?: string;
}

export function QrModal({ open, onClose, title, url, subtitle }: QrModalProps) {
  const [copied, setCopied] = React.useState(false);
  const canvasWrapRef = React.useRef<HTMLDivElement>(null);

  if (!open) return null;

  async function copyUrl() {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    toast.success("Ссылка скопирована");
    setTimeout(() => setCopied(false), 1500);
  }

  function downloadQr() {
    const canvas = canvasWrapRef.current?.querySelector("canvas");
    if (!canvas) return;
    const pngUrl = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = pngUrl;
    a.download = "dropvault-qr.png";
    a.click();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold flex items-center gap-2">
              <QrCode className="h-4 w-4 text-primary" /> {title}
            </h3>
            {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div ref={canvasWrapRef} className="flex items-center justify-center rounded-xl bg-white p-4">
          <QRCodeCanvas value={url} size={210} level="M" includeMargin={false} />
        </div>

        <p className="truncate rounded-lg bg-secondary/60 px-3 py-2 text-xs text-muted-foreground font-mono">
          {url}
        </p>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" onClick={copyUrl} className="gap-1.5">
            {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
            Копировать
          </Button>
          <Button onClick={downloadQr} className="gap-1.5">
            <Download className="h-4 w-4" />
            Скачать PNG
          </Button>
        </div>
      </div>
    </div>
  );
}
