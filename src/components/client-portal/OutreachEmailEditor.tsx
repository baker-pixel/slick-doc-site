import { useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { Bold, Italic, Link2, Loader2, Save } from "lucide-react";

export interface EditableEmail {
  id: string;
  drip_step: number | null;
  subject: string;
  html_content: string;
  scheduled_for: string;
}

interface Props {
  email: EditableEmail;
  clientAccountId: string;
  prospectName: string;
  onClose: () => void;
  onSaved: () => void;
}

// <input type="datetime-local"> speaks local time without a zone.
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * Edit one unsent outreach email: subject, body (edited in place, exactly as it
 * will look) and send time. The sender still adds the unsubscribe footer and
 * click tracking when it goes out, so links added here work like any other.
 */
export function OutreachEmailEditor({ email, clientAccountId, prospectName, onClose, onSaved }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [subject, setSubject] = useState(email.subject);
  const [when, setWhen] = useState(toLocalInput(email.scheduled_for));
  const [linkUrl, setLinkUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [height, setHeight] = useState(360);

  const doc = () => frameRef.current?.contentDocument ?? null;

  const onFrameLoad = () => {
    const d = doc();
    if (!d) return;
    d.designMode = "on"; // edit the real email in place
    setHeight(Math.min(Math.max(d.documentElement.scrollHeight + 16, 240), 520));
  };

  const format = (cmd: "bold" | "italic") => {
    frameRef.current?.contentWindow?.focus();
    doc()?.execCommand(cmd);
  };

  const addLink = () => {
    let url = linkUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url) && !/^mailto:/i.test(url)) url = `https://${url}`;
    const d = doc();
    const sel = frameRef.current?.contentWindow?.getSelection();
    if (!d || !sel || sel.isCollapsed) {
      toast({ title: "Select some text first", description: "Highlight the words in the email you want to turn into a link." });
      return;
    }
    frameRef.current?.contentWindow?.focus();
    d.execCommand("createLink", false, url);
    setLinkUrl("");
  };

  const save = async () => {
    const d = doc();
    if (!d) return;
    // Don't ship the editing state: serialize the document as plain markup.
    const html = `<!DOCTYPE html>\n${d.documentElement.outerHTML}`;
    const iso = new Date(when);
    if (isNaN(iso.getTime())) {
      toast({ title: "Pick a valid send time", variant: "destructive" });
      return;
    }
    setSaving(true);
    const { error } = await (supabase.rpc as any)("client_update_outreach_email", {
      p_client_account_id: clientAccountId,
      p_email_id: email.id,
      p_subject: subject,
      p_html: html,
      p_scheduled_for: iso.toISOString() === new Date(email.scheduled_for).toISOString() ? null : iso.toISOString(),
    });
    setSaving(false);
    if (error) {
      toast({ title: "Couldn't save changes", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Email updated", description: "Your version is what will be sent." });
    onSaved();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit email{email.drip_step ? ` · Step ${email.drip_step}` : ""} to {prospectName}</DialogTitle>
          <DialogDescription>
            Change the wording, add links, or move the send time. Click in the email to type. An unsubscribe link is added automatically when it sends.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="oe-subject">Subject</Label>
            <Input id="oe-subject" value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} />
          </div>

          <div className="space-y-1.5">
            <Label>Message</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => format("bold")} aria-label="Bold"><Bold className="h-3.5 w-3.5" /></Button>
              <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={() => format("italic")} aria-label="Italic"><Italic className="h-3.5 w-3.5" /></Button>
              <Input
                value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLink(); } }}
                placeholder="Paste a link, then select text and click Add link"
                className="h-8 min-w-[220px] flex-1 text-xs"
              />
              <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs" onClick={addLink} disabled={!linkUrl.trim()}>
                <Link2 className="h-3.5 w-3.5" /> Add link
              </Button>
            </div>
            <iframe
              ref={frameRef}
              title="Email body"
              sandbox="allow-same-origin"
              srcDoc={email.html_content}
              onLoad={onFrameLoad}
              style={{ height }}
              className="block w-full rounded-lg border bg-white"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="oe-when">Send at</Label>
            <Input id="oe-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="w-64" />
            <p className="text-xs text-muted-foreground">Your local time. Later steps can't go out before earlier ones.</p>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button onClick={save} disabled={saving || !subject.trim()} className="gap-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save changes
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
