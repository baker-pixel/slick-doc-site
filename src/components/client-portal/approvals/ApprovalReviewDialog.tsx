import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  CheckCircle, ChevronLeft, ChevronRight, Loader2, MessageSquare, AlertTriangle, Clock, ExternalLink, Ban,
  Pencil, CalendarClock, Send, ImageOff,
} from "lucide-react";
import type { PostUpdate } from "@/lib/clientPostUpdate";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { ContentRenderer, getContentTypeConfig, hasCaption } from "./ContentRenderer";
import { SocialPostPreview, extractSocialCopy, type PreviewPlatform } from "./SocialPostPreview";
import { TONE_CLASSES, formatWhen, relativeUntil, type ApprovalDisplay } from "./approvalStatus";

export interface ReviewItem {
  id: string;
  title: string;
  content_type: string;
  content_preview: string | null;
  full_content: string | null;
  status: string;
  feedback: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  platform: string | null;
  image_url?: string | null;
  // An image is planned for this post but not generated yet (review waits for it).
  imagePending?: boolean;
  // Resolved by the tab from the calendar row (falls back to the approval's own value).
  scheduledFor: string | null;
  postUrl: string | null;
  display: ApprovalDisplay;
  previewPlatform: PreviewPlatform;
  // The calendar row that will publish this post, and whether it can still be
  // changed by the client (approved, queued, not yet claimed by the publisher).
  calendarId?: string | null;
  canModify?: boolean;
}

interface Props {
  item: ReviewItem | null;
  businessName: string;
  // 1-based position within the review queue (0 when the item isn't in it).
  position: number;
  queueSize: number;
  busy: boolean;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onApprove: (id: string) => void;
  onRequestChanges: (id: string, note: string, neverSay?: string, imageNote?: string) => void;
  onDecline: (id: string) => void;
  // Edit / reschedule / post-now on an approved post. Resolves true on success.
  onUpdatePost?: (calendarId: string, update: PostUpdate) => Promise<boolean>;
}

// <input type="datetime-local"> works in local time without a zone.
const toLocalInput = (iso: string | null) => format(iso ? new Date(iso) : new Date(Date.now() + 3_600_000), "yyyy-MM-dd'T'HH:mm");
const X_LIMIT = 280;

const QUICK_REASONS = ["Tone doesn't sound like us", "Wrong or poor image", "Facts need fixing", "Invents a feature or claim", "Too long", "Wrong timing", "Off-topic"];

const isSocial = (t: string) => ["social_post", "social_media"].includes(t.toLowerCase().replace(/\s+/g, "_"));

export function ApprovalReviewDialog({
  item, businessName, position, queueSize, busy, onClose, onPrev, onNext, onApprove, onRequestChanges, onDecline, onUpdatePost,
}: Props) {
  const [mode, setMode] = useState<"review" | "changes">("review");
  const [note, setNote] = useState("");
  const [neverSay, setNeverSay] = useState("");
  const [imageNote, setImageNote] = useState("");
  const [confirmDecline, setConfirmDecline] = useState(false);
  // Changes to an already-approved post.
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [dropImage, setDropImage] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [whenValue, setWhenValue] = useState("");
  const [confirmNow, setConfirmNow] = useState(false);
  const [saving, setSaving] = useState(false);

  // Fresh state whenever a different post comes up (e.g. auto-advance).
  useEffect(() => {
    setMode("review");
    setNote(item?.feedback ?? "");
    setNeverSay("");
    setImageNote("");
    setConfirmDecline(false);
    setEditing(false);
    setRescheduling(false);
    setConfirmNow(false);
  }, [item?.id]);

  // ← / → move through the queue. Deliberately no key for Approve: a stray
  // keypress must never publish something.
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.isContentEditable)) return;
      if (e.key === "ArrowLeft" && onPrev) onPrev();
      if (e.key === "ArrowRight" && onNext) onNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, onPrev, onNext]);

  const social = item ? isSocial(item.content_type) : false;
  const copy = useMemo(() => (item && social ? extractSocialCopy(item.full_content || item.content_preview) : null), [item, social]);

  if (!item) return null;

  const typeConfig = getContentTypeConfig(item.content_type);
  const pending = item.status === "pending";
  const canApprove = hasCaption(item) && !item.imagePending;
  const when = item.scheduledFor ? relativeUntil(item.scheduledFor) : null;
  const noteOk = note.trim().length > 0 || imageNote.trim().length > 0;
  const manage = !pending && !!item.canModify && !!item.calendarId && !!onUpdatePost;
  const isX = item.previewPlatform === "twitter";
  const canDropImage = !!item.image_url && item.previewPlatform !== "instagram";

  // Runs one change, then closes whichever control opened it.
  const run = async (update: PostUpdate, done: () => void) => {
    if (!item.calendarId || !onUpdatePost) return;
    setSaving(true);
    const ok = await onUpdatePost(item.calendarId, update);
    setSaving(false);
    if (ok) done();
  };
  const startEdit = () => {
    setDraftText(copy?.text ?? "");
    setDropImage(false);
    setRescheduling(false);
    setEditing(true);
  };
  const textChanged = draftText.trim() !== (copy?.text ?? "").trim();
  const editValid = draftText.trim().length >= 15 && (!isX || draftText.trim().length <= X_LIMIT);

  return (
    <>
      <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent className="max-w-5xl w-[calc(100vw-1.5rem)] p-0 gap-0 max-h-[92vh] flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
            <div className="min-w-0">
              <DialogTitle className="text-lg leading-snug truncate">{item.title}</DialogTitle>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="outline" className={cn("border-0", typeConfig.bgColor, typeConfig.color)}>{typeConfig.label}</Badge>
                <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 font-medium", TONE_CLASSES[item.display.tone])}>
                  {item.display.label}
                </span>
                <span className="text-muted-foreground">Submitted {format(new Date(item.submitted_at), "MMM d 'at' h:mm a")}</span>
              </DialogDescription>
            </div>
            {pending && queueSize > 1 && (
              <div className="flex items-center gap-1 shrink-0 mr-6">
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onPrev} disabled={!onPrev || busy} aria-label="Previous post">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-xs text-muted-foreground tabular-nums min-w-[3.5rem] text-center">{position} of {queueSize}</span>
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onNext} disabled={!onNext || busy} aria-label="Next post">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto">
            <div className="grid md:grid-cols-[minmax(0,1fr)_320px]">
              <div className="p-5 bg-muted/30">
                {manage && editing ? (
                  <div className="rounded-xl border bg-card p-4 max-w-xl mx-auto w-full space-y-3">
                    <label htmlFor="edit-caption" className="text-sm font-medium">Edit the caption</label>
                    <Textarea
                      id="edit-caption"
                      autoFocus
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      rows={10}
                      className="resize-y"
                    />
                    <p className={cn("text-xs", isX && draftText.trim().length > X_LIMIT ? "text-destructive font-medium" : "text-muted-foreground")}>
                      {isX ? `${draftText.trim().length}/${X_LIMIT} characters` : `${draftText.trim().length} characters`}
                    </p>
                    {item.image_url && (
                      <div className="flex items-start gap-3 rounded-lg border p-2">
                        <img src={item.image_url} alt="" className={cn("h-16 w-16 rounded object-cover shrink-0", dropImage && "opacity-30")} />
                        <div className="text-sm space-y-1">
                          {canDropImage ? (
                            <label className="flex items-center gap-2 cursor-pointer">
                              <input type="checkbox" checked={dropImage} onChange={(e) => setDropImage(e.target.checked)} />
                              <span className="flex items-center gap-1"><ImageOff className="h-3.5 w-3.5" /> Post without this image</span>
                            </label>
                          ) : (
                            <p className="text-muted-foreground">Instagram posts need an image, so this one stays.</p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ) : social && copy ? (
                  <SocialPostPreview
                    platform={item.previewPlatform}
                    businessName={businessName}
                    text={copy.text}
                    hashtags={copy.hashtags}
                    imageUrl={item.image_url}
                    imagePending={item.imagePending}
                    whenLabel={item.scheduledFor ? formatWhen(item.scheduledFor) : null}
                  />
                ) : (
                  <div className="rounded-xl border bg-card p-4 max-w-2xl mx-auto">
                    <ContentRenderer content={item.full_content || item.content_preview} contentType={item.content_type} />
                  </div>
                )}
              </div>

              <aside className="p-5 space-y-5 border-t md:border-t-0 md:border-l">
                <section>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">When it goes out</h4>
                  {item.scheduledFor ? (
                    <div className="space-y-1">
                      <p className="text-sm font-medium flex items-center gap-2">
                        <Clock className="h-4 w-4 text-muted-foreground" />
                        {formatWhen(item.scheduledFor)}
                      </p>
                      {pending && when && (
                        <p className={cn("text-xs", when.urgent ? "text-amber-700 dark:text-amber-400 font-medium" : "text-muted-foreground")}>
                          {when.past ? "The planned time has passed — approve to publish it." : `Review needed — it's due ${when.text}.`}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">We'll pick the best time once you approve.</p>
                  )}
                  {!pending && item.display.detail && <p className="text-xs text-muted-foreground mt-2">{item.display.detail}</p>}
                  {item.postUrl && (
                    <a href={item.postUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
                      View live post <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </section>

                {manage && (
                  <section className="space-y-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Make a change</h4>
                    {editing ? (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={saving || !editValid || (!textChanged && !dropImage)}
                          onClick={() => run({ action: "edit", content: textChanged ? draftText : undefined, removeImage: dropImage }, () => setEditing(false))}
                        >
                          {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save changes
                        </Button>
                        <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
                      </div>
                    ) : rescheduling ? (
                      <div className="space-y-2">
                        <Input type="datetime-local" value={whenValue} onChange={(e) => setWhenValue(e.target.value)} className="h-9" />
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            disabled={saving || !whenValue}
                            onClick={() => run({ action: "reschedule", scheduledFor: new Date(whenValue).toISOString() }, () => setRescheduling(false))}
                          >
                            {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save date
                          </Button>
                          <Button size="sm" variant="ghost" disabled={saving} onClick={() => setRescheduling(false)}>Cancel</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {social && (
                          <Button variant="outline" size="sm" className="justify-start" onClick={startEdit} disabled={busy}>
                            <Pencil className="h-4 w-4 mr-2" /> Edit caption or image
                          </Button>
                        )}
                        <Button variant="outline" size="sm" className="justify-start" onClick={() => { setWhenValue(toLocalInput(item.scheduledFor)); setRescheduling(true); }} disabled={busy}>
                          <CalendarClock className="h-4 w-4 mr-2" /> Change date &amp; time
                        </Button>
                        <Button variant="outline" size="sm" className="justify-start" onClick={() => setConfirmNow(true)} disabled={busy}>
                          <Send className="h-4 w-4 mr-2" /> Post now
                        </Button>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">You can change this until it starts sending.</p>
                  </section>
                )}

                {!canApprove && pending && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 flex gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    The caption is still being written, so this can't be approved yet. It will update here automatically.
                  </div>
                )}

                {item.imagePending && pending && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 flex gap-2">
                    <Loader2 className="h-4 w-4 shrink-0 mt-0.5 animate-spin" />
                    The image is still being created. You can approve once you've seen it. It will appear here automatically.
                  </div>
                )}

                {item.feedback && !pending && (
                  <section>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Your feedback</h4>
                    <div className="rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap">{item.feedback}</div>
                    {item.reviewed_at && <p className="text-xs text-muted-foreground mt-1.5">Sent {format(new Date(item.reviewed_at), "MMM d 'at' h:mm a")}</p>}
                  </section>
                )}

                {pending && mode === "changes" && (
                  <section className="space-y-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
                      <MessageSquare className="h-3.5 w-3.5" /> What should change?
                    </h4>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_REASONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setNote((n) => (n.includes(r) ? n : n ? `${n}\n${r}` : r))}
                          className="text-xs rounded-full border px-2.5 py-1 hover:bg-muted transition-colors"
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    <Textarea
                      autoFocus
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Tell us what to change in the text — we'll revise it and send it back to you."
                      rows={5}
                      className="resize-none"
                    />
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">
                        Want a different image? Describe it (optional)
                      </label>
                      <Textarea
                        value={imageNote}
                        onChange={(e) => setImageNote(e.target.value)}
                        placeholder="e.g. show a team working together, warmer colors, no people"
                        rows={2}
                        className="resize-none text-sm"
                      />
                      <p className="text-xs text-muted-foreground">We'll create a new image from your note and show it to you before anything is posted.</p>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">
                        Is it claiming something untrue? Tell us what never to say (optional)
                      </label>
                      <Input
                        value={neverSay}
                        onChange={(e) => setNeverSay(e.target.value)}
                        placeholder="e.g. real-time AI analytics, HR system integrations"
                        className="h-8 text-sm"
                      />
                      <p className="text-xs text-muted-foreground">We'll add it to your "Never say" list so future posts avoid it.</p>
                    </div>
                  </section>
                )}
              </aside>
            </div>
          </div>

          {/* Sticky action bar */}
          {pending && (
            <div className="border-t bg-background px-5 py-3 flex flex-wrap items-center gap-2 justify-between">
              {mode === "review" ? (
                <>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" onClick={() => setMode("changes")} disabled={busy}>
                      <MessageSquare className="h-4 w-4 mr-2" /> Request changes
                    </Button>
                    <Button variant="ghost" className="text-muted-foreground" onClick={() => setConfirmDecline(true)} disabled={busy}>
                      <Ban className="h-4 w-4 mr-2" /> Don't post this
                    </Button>
                  </div>
                  <Button onClick={() => onApprove(item.id)} disabled={busy || !canApprove} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
                    {item.scheduledFor && !(when?.past) ? "Approve & schedule" : "Approve"}
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="ghost" onClick={() => setMode("review")} disabled={busy}>Back</Button>
                  <Button onClick={() => onRequestChanges(item.id, note.trim(), neverSay.trim() || undefined, imageNote.trim() || undefined)} disabled={busy || !noteOk}>
                    {busy && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                    Send feedback
                  </Button>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmNow} onOpenChange={setConfirmNow}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Post this now?</AlertDialogTitle>
            <AlertDialogDescription>
              It will be published to {item.previewPlatform === "twitter" ? "X" : item.previewPlatform === "other" ? "your account" : item.previewPlatform.replace(/^\w/, (c) => c.toUpperCase())} right away instead of {item.scheduledFor ? formatWhen(item.scheduledFor) : "its planned time"}. This can't be undone from here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Not yet</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving}
              onClick={(e) => { e.preventDefault(); run({ action: "post_now" }, () => setConfirmNow(false)); }}
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Post now
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDecline} onOpenChange={setConfirmDecline}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Don't post this?</AlertDialogTitle>
            <AlertDialogDescription>
              It won't be published and our team won't revise it. If you'd like a different version instead, choose "Request changes".
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep reviewing</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmDecline(false); onDecline(item.id); }}>Don't post</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
