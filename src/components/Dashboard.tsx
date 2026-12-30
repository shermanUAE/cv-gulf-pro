import { UsageMeter } from "./UsageMeter";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { MembershipModal } from "./MembershipModal";
import { SiteFooter, SiteHeader, PhotoBanner } from "./SiteHeader";
import { openSavedCv } from "../lib/drafts";
import { deliverFile } from "../lib/export/download";
import { deleteSavedCv, deleteVideo, listSavedCvs, readVideo, saveVideo, savedCvRecord, upsertSavedCv, type SavedCv, type VideoProfile } from "../lib/library";
import { useAuth } from "../lib/session";
import { useLocale } from "../lib/i18n";
import { dashboardCopy } from "../lib/ui-copy";
import { MemberTools } from "./MemberTools";

export function Dashboard() {
  const auth = useAuth();
  const copy = dashboardCopy(useLocale().locale);
  if (!auth.ready) return <div className="min-h-screen bg-sand-50" />;
  if (!auth.user) {
    return (
      <div className="min-h-screen bg-sand-50 text-navy-900">
        <SiteHeader />
        <main className="mx-auto max-w-xl px-6 py-24 text-center">
          <p className="text-[11px] font-semibold tracking-widest text-gold-700 uppercase">{copy.members}</p>
          <h1 className="font-display text-5xl">{copy.signedOutTitle}</h1>
          <p className="text-navy-900/70">{copy.signedOutBody}</p>
          <Link to="/auth" className="mt-6 inline-flex rounded-xl bg-navy-900 px-6 py-3 text-sm font-semibold text-sand-50 no-underline">{copy.signIn}</Link>
        </main>
        <SiteFooter />
      </div>
    );
  }
  return <MemberStudio />;
}

type PaymentState = { status: "paid" | "pending" | "failed"; reference?: string; source?: string };

function PaymentReturnBanner() {
  const auth = useAuth();
  const copy = dashboardCopy(useLocale().locale);
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const returning = params.get("payment") === "return";
  const reference = params.get("reference") || params.get("order") || params.get("orderid") || sessionStorage.getItem("cvgp_payment_reference") || "";
  const [state, setState] = useState<PaymentState | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      const query = reference ? `?reference=${encodeURIComponent(reference)}` : "";
      const membership = await fetch(`/api/payments/paynow/status${query}`, { credentials: "include" });
      const membershipBody = (await membership.json().catch(() => ({}))) as PaymentState & { paid?: boolean };
      if (membership.ok) {
        setState({ status: membershipBody.status, reference: membershipBody.reference, source: membershipBody.source });
        if (membershipBody.status === "paid") await auth.refresh();
        return;
      }
      const addon = await fetch(`/api/payments/addon/status${query}`, { credentials: "include" });
      const addonBody = (await addon.json().catch(() => ({}))) as PaymentState;
      setState(addon.ok ? addonBody : { status: "failed", reference });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!returning) return;
    void load();
    const timer = window.setInterval(() => {
      setState((current) => {
        if (current?.status === "pending") void load();
        return current;
      });
    }, 4000);
    return () => window.clearInterval(timer);
    // URL paid/unlocked flags are ignored; only the server record is trusted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returning, reference]);

  if (!returning) return null;
  const status = state?.status ?? "pending";
  return (
    <section className="rounded-2xl bg-white p-6 ring-1 ring-black/5">
      <p className="text-[11px] font-semibold tracking-widest text-gold-700 uppercase">{copy.paymentReturn}</p>
      <h2 className="font-display mt-2 text-3xl">{status === "paid" ? copy.paid : status === "failed" ? copy.failed : copy.pending}</h2>
      <p className="mt-2 text-sm text-navy-900/70">
        {status === "paid" ? copy.paidBody : status === "failed" ? copy.failedBody : copy.pendingBody}
      </p>
      {state?.reference && <p className="mt-2 text-xs text-navy-900/55">{copy.reference} {state.reference}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy} className="rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-sand-50" onClick={() => void load()}>{busy ? copy.checking : copy.refresh}</button>
        {status !== "paid" && <button type="button" className="rounded-xl bg-gold-600 px-4 py-2 text-sm font-semibold text-navy-950" onClick={() => void auth.unlock()}>{copy.retry}</button>}
        <a className="rounded-xl bg-sand-100 px-4 py-2 text-sm font-semibold text-navy-900 no-underline" href="mailto:support@cvgulfpro.com">{copy.emailSupport}</a>
      </div>
    </section>
  );
}

function MemberStudio() {
  const auth = useAuth();
  const copy = dashboardCopy(useLocale().locale);
  const email = auth.user!.email;
  const [rows, setRows] = useState<SavedCv[]>([]);
  const [video, setVideo] = useState<VideoProfile | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const pending = useRef<{ record: SavedCv; format: "pdf" | "docx" } | null>(null);

  async function refresh() {
    setRows(await listSavedCvs(email));
    setVideo(await readVideo(email));
  }

  useEffect(() => {
    void refresh();
  }, [email]);

  async function runDownload(record: SavedCv, format: "pdf" | "docx") {
    const blob = format === "pdf"
      ? await import("../lib/export/cv-pdf").then(({ generateCvPdf }) => generateCvPdf(record.cv))
      : await import("../lib/export/cv-docx").then(({ generateCvDocx }) => generateCvDocx(record.cv));
    await deliverFile(blob, `${record.title}.${format === "pdf" ? "pdf" : "docx"}`);
  }

  function download(record: SavedCv, format: "pdf" | "docx") {
    if (!auth.user?.unlocked) {
      pending.current = { record, format };
      setPayOpen(true);
      return;
    }
    void runDownload(record, format);
  }

  async function confirmAccess(input: { mode: "signup" | "login" | "unlock"; name: string; email: string; password: string }) {
    setPayBusy(true);
    setPayError(null);
    try {
      if (input.mode === "login") await auth.login({ email: input.email, password: input.password });
      await auth.unlock();
      setPayOpen(false);
      const next = pending.current;
      pending.current = null;
      if (next) await runDownload(next.record, next.format);
    } catch (caught) {
      setPayError(caught instanceof Error ? caught.message : "Please try again.");
    } finally {
      setPayBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner image="/images/dubai-marina-twilight.jpg" title={copy.studioTitle} lede={copy.studioLede} />
      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-10">
        <PaymentReturnBanner />
        <UsageMeter />
        <section className="rounded-2xl bg-navy-950 p-6 text-sand-50">
          <div className="grid gap-6 md:grid-cols-2">
            <div><div className="text-[10px] tracking-widest text-gold-500 uppercase">{copy.account}</div><div className="mt-2 font-semibold break-all">{email}</div></div>
            <div><div className="text-[10px] tracking-widest text-gold-500 uppercase">{copy.lifetime}</div><div className="mt-2">{auth.user?.unlocked ? copy.active : copy.inactive}</div></div>
          </div>
          <div className="mt-6 flex flex-wrap gap-2 text-sm">{Object.entries(copy.links).map(([to, label]) => <Link key={to} to={to} className="rounded-full bg-white/10 px-3 py-1 text-sand-50 no-underline">{label}</Link>)}</div>
        </section>
        <section>
          <h2 className="font-display text-4xl">{copy.saved}</h2>
          {rows.length === 0 && <p className="text-navy-900/60">{copy.empty}</p>}
          <div className="mt-4 grid gap-4">
            {rows.map((row) => (
              <article key={row.id} className="grid items-center gap-3 rounded-2xl bg-white p-5 ring-1 ring-black/5 md:grid-cols-[1.4fr_auto]">
                <div>
                  <h3 className="font-display mt-0 text-2xl">{row.title}</h3>
                  <p className="mb-0 text-sm text-navy-900/60">{row.targetRole || copy.roleUnset} · {row.template[0]?.toUpperCase()}{row.template.slice(1)} · {row.language.toUpperCase()} · {new Date(row.updatedAt).toLocaleString("en-AE")}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link to="/builder" className="rounded-lg bg-navy-900 px-3 py-2 text-xs font-semibold text-sand-50 no-underline" onClick={() => openSavedCv(row.cv, row.title)}>{copy.open}</Link>
                  <button type="button" className="rounded-lg bg-sand-100 px-3 py-2 text-xs font-semibold" onClick={() => void upsertSavedCv(savedCvRecord(email, structuredClone(row.cv), `${copy.copyOf} ${row.title}`)).then(setRows)}>{copy.duplicate}</button>
                  <button type="button" className="rounded-lg bg-sand-100 px-3 py-2 text-xs font-semibold" onClick={() => void download(row, "pdf")}>{copy.pdf}</button>
                  <button type="button" className="rounded-lg bg-sand-100 px-3 py-2 text-xs font-semibold" onClick={() => void download(row, "docx")}>{copy.word}</button>
                  <button type="button" className="rounded-lg px-3 py-2 text-xs font-semibold text-red-800" onClick={() => void deleteSavedCv(email, row.id).then(setRows)}>{copy.delete}</button>
                </div>
              </article>
            ))}
          </div>
        </section>
        <MemberTools cv={rows[0]?.cv ?? null} />
        <VideoStudio email={email} video={video} onChange={setVideo} />
      </div>
      <MembershipModal open={payOpen} user={auth.user} busy={payBusy} error={payError} onClose={() => setPayOpen(false)} onSubmit={(input) => void confirmAccess(input)} />
      <SiteFooter />
    </div>
  );
}

function VideoStudio({ email, video, onChange }: { email: string; video: VideoProfile | null; onChange: (video: VideoProfile | null) => void }) {
  const copy = dashboardCopy(useLocale().locale);
  const prompts = [copy.prompt1, copy.prompt2, copy.prompt3];
  const [seconds, setSeconds] = useState(0);
  const [recording, setRecording] = useState(false);
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef(0);

  useEffect(() => {
    if (!video) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(video.blob);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [video]);

  function stop() {
    window.clearInterval(timer.current);
    recorder.current?.stop();
    setRecording(false);
  }

  async function start() {
    setCameraNote(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      const media = new MediaRecorder(stream);
      chunks.current = [];
      media.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data); };
      media.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks.current, { type: media.mimeType || "video/webm" });
        void persist(blob, media.mimeType || "video/webm", "Introduction");
      };
      recorder.current = media;
      media.start();
      setSeconds(0);
      setRecording(true);
      timer.current = window.setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= 90) stop();
          return value + 1;
        });
      }, 1000);
    } catch {
      setCameraNote(copy.noCamera);
    }
  }

  async function persist(blob: Blob, mime: string, name: string) {
    try {
      const profile = { email, name, mime, blob, updatedAt: Date.now() };
      await saveVideo(profile);
      onChange(profile);
      toast.success(copy.videoSaved);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : copy.videoFailed);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      toast.error(copy.videoLarge);
      return;
    }
    await persist(file, file.type || "video/mp4", file.name);
  }

  return (
    <section className="rounded-2xl bg-white p-6 ring-1 ring-black/5">
      <p className="text-[11px] font-semibold tracking-widest text-gold-700 uppercase">{copy.videoEyebrow}</p>
      <h2 className="font-display text-4xl">{copy.videoTitle}</h2>
      <ol className="mt-4 grid gap-2 text-sm md:grid-cols-3">{prompts.map((line, index) => <li key={line} className="rounded-xl bg-sand-50 p-4"><span className="text-gold-700">{index + 1}.</span> {line}</li>)}</ol>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {!recording ? <button type="button" className="rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-sand-50" onClick={() => void start()}>{copy.start}</button> : <button type="button" className="rounded-xl bg-gold-600 px-4 py-2 text-sm font-semibold" onClick={stop}>{copy.stop} · {seconds}s / 90</button>}
        <button type="button" className="rounded-xl bg-sand-100 px-4 py-2 text-sm font-semibold" onClick={() => { setSeconds(0); setCameraNote(null); }}>{copy.retake}</button>
        <label className="rounded-xl bg-sand-100 px-4 py-2 text-sm font-semibold">{copy.upload}<input className="hidden" type="file" accept="video/mp4,video/webm" onChange={(event) => void onFile(event.target.files?.[0])} /></label>
        {video && <span className="rounded-full bg-gold-600/15 px-3 py-1 text-xs font-semibold text-gold-700">{copy.savedVideo}</span>}
      </div>
      {cameraNote && <p className="text-sm text-navy-900/70">{cameraNote}</p>}
      {preview && (
        <div className="mt-4">
          <video className="max-h-80 w-full rounded-xl bg-navy-950" controls src={preview} />
          <div className="mt-3 flex gap-2">
            <a className="rounded-lg bg-sand-100 px-3 py-2 text-xs font-semibold" href={preview} download={`cv-gulf-introduction.${video?.mime.includes("mp4") ? "mp4" : "webm"}`}>{copy.download}</a>
            <button type="button" className="rounded-lg px-3 py-2 text-xs font-semibold text-red-800" onClick={() => void deleteVideo(email).then(() => onChange(null))}>{copy.delete}</button>
          </div>
        </div>
      )}
    </section>
  );
}
