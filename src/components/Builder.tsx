import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, Download, FileDown, FileText, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { SiteHeader } from "./SiteHeader";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { AiDraftCard, AtsTool, BulletsTool, CvImport, SkillsTool, SummaryTool, TranslationCard } from "./CvAiTools";
import { MembershipModal } from "./MembershipModal";
import { SectorPicker } from "./SectorPicker";
import { MemberTools } from "./MemberTools";
import { cvFilename, labels, lines, personalDetails } from "../lib/cv-document";
import { deliverFile, exportPhoto, pngBytesToDataUrl } from "../lib/export/download";
import { patchCv, type CV, type TemplateId } from "../lib/builder-model";
import { useDrafts } from "../lib/drafts";
import { savedCvRecord, upsertSavedCv } from "../lib/library";
import { useAuth } from "../lib/session";
import { documentValue, drivingOptions, noticeOptions, resolveOption, suggestSector, visaOptions } from "../lib/options";
import { useLocale } from "../lib/i18n";
import { builderCopy } from "../lib/ui-copy";

const inputCls = "w-full px-3 py-2 bg-sand-50 border border-navy-900/10 rounded-lg text-sm focus:ring-2 focus:ring-gold-600 focus:border-transparent outline-none";
const templates: { id: TemplateId; label: string }[] = [
  { id: "classic", label: "Classic" },
  { id: "modern", label: "Modern" },
  { id: "creative", label: "Creative" },
];

export function Builder() {
  const drafts = useDrafts();
  const { locale } = useLocale();
  const copy = builderCopy(locale);
  const cv = drafts.active.cv;
  const [params] = useSearchParams();
  const [exporting, setExporting] = useState<"pdf" | "docx" | null>(null);
  const auth = useAuth();
  const [payOpen, setPayOpen] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const [pending, setPending] = useState<"pdf" | "docx" | null>(null);
  const lock = useRef(false);
  const libraryId = useRef(crypto.randomUUID());
  const [autoSave, setAutoSave] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const applied = useRef(false);
  const sectorManual = useRef(false);

  useEffect(() => {
    if (!autoSave || !auth.user) return;
    const handle = window.setTimeout(() => {
      void upsertSavedCv(savedCvRecord(auth.user!.email, cv, cv.fullName || copy.untitled, libraryId.current)).then(() => setSaveNote(copy.savedDashboard));
    }, 1200);
    return () => window.clearTimeout(handle);
  }, [autoSave, auth.user, cv]);

  useEffect(() => {
    if (applied.current) return;
    const requested = params.get("template");
    if (requested === "classic" || requested === "modern" || requested === "creative") {
      applied.current = true;
      drafts.updateCv(patchCv(cv, { template: requested }));
    }
  }, [params, cv, drafts]);

  const update = <K extends keyof CV>(key: K, value: CV[K]) => drafts.updateCv(patchCv(cv, { [key]: value }));

  useEffect(() => {
    if (sectorManual.current) return;
    const match = suggestSector(cv.headline);
    if (match && cv.sector !== match.en) update("sector", match.en);
  }, [cv.headline, cv.sector, update]);

  async function runDownload(format: "pdf" | "docx") {
    if (lock.current) return;
    lock.current = true;
    setExporting(format);
    try {
      const photo = cv.showPhoto && cv.photoUrl ? await exportPhoto(cv.photoUrl) : undefined;
      const blob = format === "pdf"
        ? await import("../lib/export/cv-pdf").then(({ generateCvPdf }) => generateCvPdf(cv, undefined, photo ? pngBytesToDataUrl(photo) : undefined))
        : await import("../lib/export/cv-docx").then(({ generateCvDocx }) => generateCvDocx(cv, undefined, photo));
      await deliverFile(blob, cvFilename(cv, format));
      toast.success(copy.downloadStarted);
    } catch {
      toast.error(copy.downloadFailed);
    } finally {
      setExporting(null);
      lock.current = false;
    }
  }

  function download(format: "pdf" | "docx") {
    if (!auth.user?.unlocked) {
      setPayError(null);
      setPending(format);
      setPayOpen(true);
      return;
    }
    void runDownload(format);
  }

  async function confirmAccess(input: { mode: "signup" | "login" | "unlock"; name: string; email: string; password: string }) {
    setPayBusy(true);
    setPayError(null);
    try {
      if (input.mode === "signup") await auth.signup({ name: input.name, email: input.email, password: input.password });
      if (input.mode === "login") await auth.login({ email: input.email, password: input.password });
      await auth.unlock();
      setPayOpen(false);
      const format = pending;
      setPending(null);
      if (format) await runDownload(format);
    } catch (caught) {
      setPayError(caught instanceof Error ? caught.message : "Please try again.");
    } finally {
      setPayBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader>
        <div className="flex items-center gap-3">
          <h1 className="text-sm font-semibold text-navy-900 whitespace-nowrap">{copy.title}</h1>
          <span role="status" className="hidden text-xs text-muted-foreground md:inline whitespace-nowrap">{saveNote || (drafts.storageError || copy.saved)}{(saveNote === copy.signInSave) && <> <Link to="/auth" className="underline">{copy.signIn}</Link></>}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          <select aria-label={copy.template} value={cv.template} onChange={(event) => update("template", event.target.value as TemplateId)} className={inputCls + " w-auto min-w-28 py-1.5"}>
            {templates.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <div role="group" aria-label={copy.language} className="flex items-center gap-1">
            <Button size="sm" variant={cv.cvLanguage === "en" ? "secondary" : "ghost"} aria-pressed={cv.cvLanguage === "en"} onClick={() => update("cvLanguage", "en")}>{copy.english}</Button>
            <Button size="sm" variant={cv.cvLanguage === "ar" ? "secondary" : "ghost"} aria-pressed={cv.cvLanguage === "ar"} onClick={() => update("cvLanguage", "ar")}>{copy.arabic}</Button>
          </div>
          <Button size="sm" variant="outline" onClick={() => {
            if (!auth.user) { setSaveNote(copy.signInSave); return; }
            void upsertSavedCv(savedCvRecord(auth.user.email, cv, cv.fullName || copy.untitled, libraryId.current)).then(() => setSaveNote(copy.savedDashboard));
          }}>{copy.saveDashboard}</Button>
          <label className="hidden items-center gap-1.5 text-xs whitespace-nowrap xl:flex"><input type="checkbox" checked={autoSave} onChange={(event) => setAutoSave(event.target.checked)} />{copy.autoSave}</label>
          {!auth.user?.unlocked && <span className="hidden rounded-full bg-gold-600/15 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-gold-700 2xl:inline">{copy.lifetime}</span>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" disabled={Boolean(exporting)}>
                {exporting ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
                {exporting ? copy.preparing : copy.download}
                <ChevronDown className="size-3" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => download("pdf")}><FileDown /> {copy.pdf}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => download("docx")}><FileText /> {copy.word}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </SiteHeader>

      <div className="mx-auto grid max-w-[1400px] grid-cols-1 items-start gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 space-y-6 no-print">
          <TranslationCard cv={cv} apply={(patch) => drafts.updateCv(patchCv(cv, patch))} />
          <CvImport cv={cv} apply={(patch) => drafts.updateCv(patchCv(cv, patch))} />
          <SectionCard number="01" title={copy.sectionUae}>
            <PhotoUpload value={cv.photoUrl} onChange={(url) => update("photoUrl", url)} name={cv.fullName} copy={copy} />
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <Field label={copy.fullName}><input aria-label={copy.fullName} value={cv.fullName} onChange={(e) => update("fullName", e.target.value)} className={inputCls} /></Field>
              <Field label={copy.headline}><input aria-label={copy.headline} value={cv.headline} onChange={(e) => update("headline", e.target.value)} className={inputCls} placeholder="English Teacher" /></Field>
              <Field label={copy.sector}><SectorPicker value={cv.sector} jobTitle={cv.headline} onManual={() => { sectorManual.current = true; }} onChange={(value) => update("sector", value)} /></Field>
              <Field label={copy.nationality}><input aria-label={copy.nationality} value={cv.nationality} onChange={(e) => update("nationality", e.target.value)} className={inputCls} /></Field>
              <Field label={copy.visa}><OptionSelect label={copy.visa} otherLabel={copy.other} value={cv.visaStatus} options={visaOptions.map((item) => item.en)} onChange={(value) => update("visaStatus", value)} /></Field>
              <Field label={copy.emiratesId}><input aria-label={copy.emiratesId} value={cv.emiratesId} onChange={(e) => update("emiratesId", e.target.value)} placeholder="784-XXXX-XXXXXXX-X" className={inputCls} /></Field>
              <Field label={copy.licence}><OptionSelect label={copy.licence} otherLabel={copy.other} value={cv.drivingLicense} options={drivingOptions.map((item) => item.en)} onChange={(value) => update("drivingLicense", value)} /></Field>
              <Field label={copy.dob}><input aria-label={copy.dob} type="date" value={cv.dateOfBirth} onChange={(e) => update("dateOfBirth", e.target.value)} className={inputCls} /></Field>
              <Field label={copy.availability}><input aria-label={copy.availability} value={cv.availability} onChange={(e) => update("availability", e.target.value)} className={inputCls} /></Field>
              <Field label={copy.linkedin}><input aria-label={copy.linkedin} type="url" value={cv.linkedin} onChange={(e) => update("linkedin", e.target.value)} className={inputCls} /></Field>
              <Field label={copy.notice}><OptionSelect label={copy.notice} otherLabel={copy.other} value={cv.noticePeriod} options={noticeOptions.map((item) => item.en)} onChange={(value) => update("noticePeriod", value)} /></Field>
              <Field label={copy.email}><input aria-label={copy.email} value={cv.email} onChange={(e) => update("email", e.target.value)} className={inputCls} /></Field>
              <Field label={copy.phone}><input aria-label={copy.phone} value={cv.phone} onChange={(e) => update("phone", e.target.value)} className={inputCls} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cv.showDateOfBirth} onChange={(e) => update("showDateOfBirth", e.target.checked)} />{copy.includeDob}</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cv.showEmiratesId} onChange={(e) => update("showEmiratesId", e.target.checked)} />{copy.includeId}</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cv.showPhoto} onChange={(e) => update("showPhoto", e.target.checked)} />{copy.includePhoto}</label>
              <Field label={copy.location}><input aria-label={copy.location} value={cv.location} onChange={(e) => update("location", e.target.value)} className={inputCls} /></Field>
            </div>
          </SectionCard>
          <AiDraftCard key={cv.cvLanguage} cv={cv} apply={(patch) => drafts.updateCv(patchCv(cv, patch))} />
          <SectionCard number="02" title={copy.summary}>
            <SummaryTool cv={cv} apply={(summary) => update("summary", summary)} />
            <textarea aria-label={copy.summary} rows={4} value={cv.summary} onChange={(e) => update("summary", e.target.value)} className={inputCls + " resize-none"} />
          </SectionCard>
          <SectionCard number="03" title={copy.experience} action={<Button variant="ghost" className="text-xs font-semibold text-gold-700" onClick={() => update("experience", [...cv.experience, { id: crypto.randomUUID(), title: "", company: "", period: "", bullets: "" }])}>{copy.addRole}</Button>}>
            <div className="space-y-4">
              {cv.experience.map((exp) => (
                <div key={exp.id} className="space-y-2 rounded-xl border border-navy-900/10 bg-sand-50/60 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <input aria-label={copy.jobTitle} value={exp.title} placeholder={copy.jobTitle} className="w-full border-0 bg-transparent p-0 font-semibold outline-none" onChange={(e) => update("experience", cv.experience.map((row) => row.id === exp.id ? { ...row, title: e.target.value } : row))} />
                    <Button variant="ghost" className="text-xs text-navy-900/70" onClick={() => update("experience", cv.experience.filter((row) => row.id !== exp.id))}>{copy.remove}</Button>
                  </div>
                  <input aria-label={copy.company} value={exp.company} placeholder={copy.company} className="w-full border-0 bg-transparent p-0 text-sm outline-none" onChange={(e) => update("experience", cv.experience.map((row) => row.id === exp.id ? { ...row, company: e.target.value } : row))} />
                  <input aria-label={copy.period} value={exp.period} placeholder={copy.period} className="w-full border-0 bg-transparent p-0 text-xs font-medium text-gold-700 outline-none" onChange={(e) => update("experience", cv.experience.map((row) => row.id === exp.id ? { ...row, period: e.target.value } : row))} />
                  <textarea aria-label={copy.bullets} rows={3} value={exp.bullets} placeholder={copy.bullets} className="w-full resize-none border-0 bg-transparent p-0 text-sm outline-none" onChange={(e) => update("experience", cv.experience.map((row) => row.id === exp.id ? { ...row, bullets: e.target.value } : row))} />
                  <BulletsTool language={cv.cvLanguage} role={exp} apply={(bullets) => update("experience", cv.experience.map((row) => row.id === exp.id ? { ...row, bullets } : row))} />
                </div>
              ))}
            </div>
          </SectionCard>
          <SectionCard number="04" title={copy.education} action={<Button variant="ghost" className="text-xs font-semibold text-gold-700" onClick={() => update("education", [...cv.education, { id: crypto.randomUUID(), degree: "", school: "", year: "" }])}>{copy.add}</Button>}>
            {cv.education.map((ed) => (
              <div key={ed.id} className="mb-2 grid grid-cols-2 items-center gap-2 sm:grid-cols-[1fr_1fr_80px_auto]">
                <input aria-label={copy.degree} value={ed.degree} placeholder={copy.degree} className={inputCls} onChange={(e) => update("education", cv.education.map((row) => row.id === ed.id ? { ...row, degree: e.target.value } : row))} />
                <input aria-label={copy.school} value={ed.school} placeholder={copy.school} className={inputCls} onChange={(e) => update("education", cv.education.map((row) => row.id === ed.id ? { ...row, school: e.target.value } : row))} />
                <input aria-label={copy.year} value={ed.year} placeholder={copy.year} className={inputCls} onChange={(e) => update("education", cv.education.map((row) => row.id === ed.id ? { ...row, year: e.target.value } : row))} />
                <Button variant="ghost" aria-label={copy.remove} onClick={() => update("education", cv.education.filter((row) => row.id !== ed.id))}>×</Button>
              </div>
            ))}
          </SectionCard>
          <SectionCard number="05" title={copy.languages} action={<Button variant="ghost" className="text-xs font-semibold text-gold-700" onClick={() => update("languages", [...cv.languages, { id: crypto.randomUUID(), name: "", level: "Fluent" }])}>{copy.add}</Button>}>
            {cv.languages.map((row) => (
              <div key={row.id} className="mb-2 grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                <input aria-label={copy.languageName} value={row.name} placeholder={copy.languageName} className={inputCls} onChange={(e) => update("languages", cv.languages.map((item) => item.id === row.id ? { ...item, name: e.target.value } : item))} />
                <select aria-label={copy.languages} value={row.level} className={inputCls} onChange={(e) => update("languages", cv.languages.map((item) => item.id === row.id ? { ...item, level: e.target.value } : item))}>
                  {["Native", "Fluent", "Professional", "Conversational", "Basic"].map((level) => <option key={level}>{level}</option>)}
                </select>
                <Button variant="ghost" aria-label={copy.remove} onClick={() => update("languages", cv.languages.filter((item) => item.id !== row.id))}>×</Button>
              </div>
            ))}
          </SectionCard>
          <SectionCard number="06" title={copy.skills}>
            <SkillsTool cv={cv} apply={(skills) => update("skills", skills)} />
            <textarea aria-label={copy.skills} rows={3} value={cv.skills} onChange={(e) => update("skills", e.target.value)} className={inputCls + " resize-none"} />
          </SectionCard>
          <AtsTool cv={cv} apply={(patch) => drafts.updateCv(patchCv(cv, patch))} />
        </div>
        <div className="min-w-0 lg:sticky lg:top-40">
          <div className="document-preview mx-auto min-h-[600px] w-full max-w-[720px] bg-card shadow-2xl ring-1 ring-border" dir={cv.cvLanguage === "ar" ? "rtl" : "ltr"} lang={cv.cvLanguage}>
            <LivePreview cv={cv} />
          </div>
          <p className="mt-4 text-center text-[11px] font-semibold text-navy-900/50 uppercase">{templates.find((item) => item.id === cv.template)?.label}</p>
        </div>
      </div>
      {cv.fullName.trim() && <div className="mx-auto max-w-[1400px] px-4 pb-16 sm:px-6"><MemberTools cv={cv} /></div>}
      <MembershipModal
        open={payOpen}
        user={auth.user}
        busy={payBusy}
        error={payError}
        onClose={() => setPayOpen(false)}
        onSubmit={(input) => void confirmAccess(input)}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block space-y-1.5"><span className="text-[10px] font-bold tracking-wider text-navy-900/60 uppercase">{label}</span>{children}</label>;
}
function SectionCard({ number, title, children, action }: { number: string; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="border-b border-border px-2 py-6 sm:px-6">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="flex items-center gap-3 font-display text-lg font-medium"><span className="flex size-7 items-center justify-center rounded-full bg-sand-100 text-[11px] font-semibold text-gold-700 ring-1 ring-gold-600/20">{number}</span>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
function OptionSelect({ value, options, onChange, label, otherLabel }: { value: string; options: string[]; onChange: (value: string) => void; label: string; otherLabel: string }) {
  const resolved = resolveOption(value);
  const shown = options.includes(value) ? value : resolved && options.includes(resolved.en) ? resolved.en : value;
  const known = options.includes(shown);
  return (
    <div className="space-y-2">
      <select aria-label={label} className={inputCls} value={known ? shown : "custom"} onChange={(event) => onChange(event.target.value === "custom" ? "" : event.target.value)}>
        {options.map((option) => <option key={option}>{option}</option>)}
        <option value="custom">{otherLabel}</option>
      </select>
      {!known && <input aria-label={`${label} — other details`} className={inputCls} value={value} onChange={(event) => onChange(event.target.value)} />}
    </div>
  );
}
function PhotoUpload({ value, onChange, name, copy }: { value: string; onChange: (url: string) => void; name: string; copy: ReturnType<typeof builderCopy> }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-navy-900/10 bg-sand-50 p-4">
      {value ? <img src={value} alt={name || copy.photo} className="size-16 rounded-lg object-cover" /> : <div className="grid size-16 place-items-center rounded-lg bg-sand-200 text-[10px] text-navy-900/70 uppercase">{copy.photo}</div>}
      <div className="min-w-0 flex-1"><div className="text-xs font-semibold">{copy.photo}</div><div className="mt-0.5 text-[11px] text-navy-900/70">{copy.photoHint}</div></div>
      <Button variant="outline" className="rounded-lg text-xs" onClick={() => inputRef.current?.click()}>{value ? copy.replace : copy.upload}</Button>
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" aria-label={copy.photo} className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => onChange(String(reader.result)); reader.readAsDataURL(file); event.target.value = ""; }} />
    </div>
  );
}

function LivePreview({ cv }: { cv: CV }) {
  if (cv.template === "modern") return <TemplateModern cv={cv} />;
  if (cv.template === "classic") return <TemplateClassic cv={cv} />;
  return <TemplateCreative cv={cv} />;
}
function TemplateCreative({ cv }: { cv: CV }) {
  const l = labels[cv.cvLanguage];
  return (
    <div className="flex h-full flex-col border-s-8 border-gold-600 font-sans text-navy-900">
      <div className="grid grid-cols-12">
        <div className="col-span-8 bg-navy-950 p-6 text-white sm:p-8">
          <h2 className="font-display text-3xl leading-none font-medium">{cv.fullName || "Your Name"}</h2>
          <p className="mt-3 text-sm text-gold-500">{cv.headline}</p>
        </div>
        <div className="col-span-4 flex flex-col justify-between bg-sand-100 p-4 text-[10px]">
          {cv.showPhoto && cv.photoUrl ? <img src={cv.photoUrl} alt="" className="mb-3 h-20 w-full object-cover" /> : <div className="mb-3 h-16 bg-gold-600/30" />}
          <div><div>{cv.location}</div><bdi dir="ltr">{cv.phone}</bdi><div><bdi dir="ltr">{cv.email}</bdi></div></div>
        </div>
      </div>
      <div className="space-y-5 p-6">
        <Block title={l.summary}><p className="text-[11px] leading-relaxed">{cv.summary}</p></Block>
        <Block title={l.experience}>{cv.experience.map((item) => <Role key={item.id} item={item} />)}</Block>
        <div className="grid gap-4 sm:grid-cols-2">
          <Block title={l.personal}><Rows cv={cv} /></Block>
          <Block title={l.skills}><p className="text-[10px]">{cv.skills}</p></Block>
        </div>
      </div>
    </div>
  );
}
function TemplateModern({ cv }: { cv: CV }) {
  const l = labels[cv.cvLanguage];
  return (
    <div className="flex h-full border-t-4 border-gold-600 font-sans">
      <aside className="w-[34%] space-y-5 bg-navy-900 p-4 text-white sm:p-6">
        {cv.showPhoto && cv.photoUrl ? <img src={cv.photoUrl} alt="" className="size-16 rounded-full object-cover ring-2 ring-gold-600" /> : null}
        <div><h2 className="font-display text-xl leading-tight">{cv.fullName}</h2><p className="mt-1 text-xs text-gold-500">{cv.headline}</p></div>
        <div className="space-y-1 text-[10px] text-white/80"><div>{cv.location}</div><bdi dir="ltr">{cv.email}</bdi><div><bdi dir="ltr">{cv.phone}</bdi></div></div>
        <Block title={l.personal} light><Rows cv={cv} dark /></Block>
        <Block title={l.skills} light><p className="text-[10px] text-white/80">{cv.skills}</p></Block>
        <Block title={l.languages} light>{cv.languages.map((item) => <div key={item.id} className="flex justify-between text-[10px] text-white/80"><span>{documentValue(item.name, cv.cvLanguage)}</span><span>{documentValue(item.level, cv.cvLanguage)}</span></div>)}</Block>
      </aside>
      <div className="min-w-0 flex-1 space-y-5 p-4 text-navy-900 sm:p-6">
        <Block title={l.summary}><p className="text-[11px] leading-relaxed">{cv.summary}</p></Block>
        <Block title={l.experience}>{cv.experience.map((item) => <Role key={item.id} item={item} />)}</Block>
        <Block title={l.education}>{cv.education.map((item) => <div key={item.id} className="text-[10px]"><span className="font-semibold">{item.degree}</span> — {item.school}, {item.year}</div>)}</Block>
      </div>
    </div>
  );
}
function TemplateClassic({ cv }: { cv: CV }) {
  const l = labels[cv.cvLanguage];
  return (
    <div className="h-full space-y-5 p-6 font-sans text-navy-900 sm:p-10">
      <header className="text-center">
        <div className="flex items-center justify-center gap-4">
          <div>
            <h2 className="font-display text-3xl font-medium tracking-wide">{cv.fullName}</h2>
            <p className="mt-1 text-sm text-navy-900/70">{cv.headline}</p>
            <p className="mt-2 text-[10px] text-navy-900/60">{cv.location} · <bdi dir="ltr">{cv.email}</bdi> · <bdi dir="ltr">{cv.phone}</bdi></p>
          </div>
          {cv.showPhoto && cv.photoUrl ? <img src={cv.photoUrl} alt="" className="size-16 object-cover" /> : null}
        </div>
        <div className="mx-auto mt-4 h-px w-40 bg-gold-600" />
      </header>
      <Block title={l.personal}><div className="rounded bg-sand-100/70 px-4 py-2"><Rows cv={cv} /></div></Block>
      <Block title={l.summary}><p className="text-[11px] leading-relaxed">{cv.summary}</p></Block>
      <Block title={l.experience}>{cv.experience.map((item) => <Role key={item.id} item={item} />)}</Block>
      <Block title={l.education}>{cv.education.map((item) => <div key={item.id} className="text-[10px]"><div className="font-semibold">{item.degree}</div><div>{item.school}, {item.year}</div></div>)}</Block>
      <Block title={l.languages}>{cv.languages.map((item) => <span key={item.id} className="me-3 text-[10px]">{documentValue(item.name, cv.cvLanguage)} · {documentValue(item.level, cv.cvLanguage)}</span>)}</Block>
    </div>
  );
}
function Block({ title, children, light = false }: { title: string; children: React.ReactNode; light?: boolean }) {
  return <div><h4 className={`mb-2 border-b pb-1 text-[10px] font-bold tracking-widest uppercase ${light ? "border-white/20 text-gold-500" : "border-gold-600 text-navy-900"}`}>{title}</h4>{children}</div>;
}
function Role({ item }: { item: CV["experience"][number] }) {
  return (
    <div className="mb-3">
      <div className="flex items-baseline justify-between gap-3"><span className="text-[11px] font-bold">{item.title}</span><span className="text-[9px] font-bold whitespace-nowrap text-gold-700">{item.period}</span></div>
      <p className="text-[10px] font-semibold">{item.company}</p>
      <ul className="list-disc space-y-0.5 ps-3.5 text-[10px] text-navy-900/70">{lines(item.bullets).map((line) => <li key={line}>{line}</li>)}</ul>
    </div>
  );
}
function Rows({ cv, dark = false }: { cv: CV; dark?: boolean }) {
  return <>{personalDetails(cv).map(([key, value]) => dark ? <div key={key} className="text-[10px] text-white/80">{key}: <bdi>{value}</bdi></div> : <div key={key} className="flex justify-between gap-2 py-0.5 text-[10px]"><span className="text-navy-900/60">{key}</span><span className="font-semibold">{value}</span></div>)}</>;
}
