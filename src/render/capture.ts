// M22 photo mode: browser-side captures of the game canvas. A PNG snapshot is
// a plain toBlob of the live canvas; a clip is a MediaRecorder over the
// canvas's captureStream. Both end in an anchor download — nothing leaves the
// machine, like every other save in this game.

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the download a moment to pick up the blob before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// MediaRecorder codec preference order; the first supported one wins.
const CLIP_MIMES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
] as const;

// Records the game canvas to a webm blob. Start/stop is manual (the Clip
// button toggles it); onDone fires once when recording stops, with the blob
// (possibly empty if the recorder produced nothing).
export class ClipRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private onDone: (blob: Blob) => void;

  constructor(onDone: (blob: Blob) => void) {
    this.onDone = onDone;
  }

  get recording(): boolean {
    return this.rec !== null;
  }

  // Returns null on success, or an error message when the browser can't
  // record (no MediaRecorder, no captureStream, no supported codec).
  start(canvas: HTMLCanvasElement): string | null {
    if (this.recording) return null;
    if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") {
      return "This browser can't record the game canvas.";
    }
    const mime = CLIP_MIMES.find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) return "This browser has no supported video codec for clips.";
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_500_000 });
    this.chunks = [];
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    rec.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      this.rec = null;
      this.onDone(new Blob(this.chunks, { type: mime }));
    };
    rec.start(250);
    this.rec = rec;
    return null;
  }

  stop(): void {
    if (this.recording) this.rec!.stop();
  }
}