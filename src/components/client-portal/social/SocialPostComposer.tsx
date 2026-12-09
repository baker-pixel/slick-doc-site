import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { getEdgeErrorMessage, friendlyEdgeMessage, describeError } from "@/lib/edge-error";
import { Sparkles, Send, Save, Loader2, Linkedin, Instagram, Twitter, Facebook, Copy, CalendarDays, ImageIcon, RefreshCw, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

interface SocialPostComposerProps {
  clientAccountId: string;
}

const PLATFORMS = [
  { id: "linkedin", name: "LinkedIn", icon: Linkedin, color: "text-[#0A66C2]", maxChars: 3000 },
  { id: "facebook", name: "Facebook", icon: Facebook, color: "text-[#1877F2]", maxChars: 63206 },
  { id: "instagram", name: "Instagram", icon: Instagram, color: "text-[#E4405F]", maxChars: 2200 },
  { id: "twitter", name: "Twitter / X", icon: Twitter, color: "text-foreground", maxChars: 280 },
];

const TONES = [
  { value: "professional", label: "Professional" },
  { value: "casual", label: "Casual & Friendly" },
  { value: "authoritative", label: "Authoritative" },
  { value: "inspirational", label: "Inspirational" },
  { value: "humorous", label: "Humorous" },
];

const WORD_COUNTS = [
  { value: "50", label: "Short (~50 words)" },
  { value: "100", label: "Medium (~100 words)" },
  { value: "150", label: "Long (~150 words)" },
  { value: "250", label: "Extended (~250 words)" },
];

interface Quota { used: number; limit: number; remaining: number; resetsAt: string }
interface ComposerUsage { text: Quota; image: Quota }

export function SocialPostComposer({ clientAccountId }: SocialPostComposerProps) {
  const [topic, setTopic] = useState("");
  const [tone, setTone] = useState("professional");
  const [wordCount, setWordCount] = useState("100");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(["linkedin"]);
  const [generatedContent, setGeneratedContent] = useState("");
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [withImage, setWithImage] = useState(true);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  // What the image looked like, saved on the post so later images (scheduled or composer) vary from it.
  const [imageLook, setImageLook] = useState<{ concept: string | null; styleId: string | null } | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [usage, setUsage] = useState<ComposerUsage | null>(null);

  // Allowance for this billing period. Best effort: if it can't load, the server still enforces the limit.
  const refreshUsage = useCallback(async () => {
    const { data } = await supabase.functions.invoke("generate-social-content", {
      body: { clientAccountId, action: "usage" },
    });
    if (data?.usage) setUsage(data.usage);
  }, [clientAccountId]);
  useEffect(() => { void refreshUsage(); }, [refreshUsage]);

  const textLeft = usage ? usage.text.remaining : null;
  const imageLeft = usage ? usage.image.remaining : null;
  const resetLabel = usage ? new Date(usage.text.resetsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";

  const togglePlatform = (id: string) => {
    setSelectedPlatforms((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const generateImage = async (content: string) => {
    if (!content.trim()) {
      toast({ title: "Write the post first", description: "The image is built from the post, so generate or write it first.", variant: "destructive" });
      return;
    }
    setImageLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("generate-social-content", {
        body: { clientAccountId, action: "image", platforms: selectedPlatforms, topic, content },
      });
      if (error || data?.error) {
        const msg = await getEdgeErrorMessage(error, data);
        throw new Error(msg ? friendlyEdgeMessage(msg) : "Could not generate the image. Please try again.");
      }
      setImageUrl(data?.imageUrl || null);
      setImageLook(data?.imageUrl ? { concept: data.imageConcept ?? null, styleId: data.imageStyleId ?? null } : null);
      if (data?.usage) setUsage(data.usage);
    } catch (err) {
      void refreshUsage();
      console.error("Error generating image:", err);
      toast({ title: "Image failed", description: `${describeError(err)} Your post text is unaffected.`, variant: "destructive" });
    } finally {
      setImageLoading(false);
    }
  };

  const handleGenerate = async () => {
    if (!topic.trim()) {
      toast({ title: "Enter a topic", description: "Please describe what you'd like to post about.", variant: "destructive" });
      return;
    }
    if (selectedPlatforms.length === 0) {
      toast({ title: "Select a platform", description: "Choose at least one platform.", variant: "destructive" });
      return;
    }

    setGenerating(true);
    try {
      const { data, error } = await supabase.functions.invoke("generate-social-content", {
        body: {
          clientAccountId,
          platforms: selectedPlatforms,
          topic,
          tone,
          wordCount: parseInt(wordCount, 10),
        },
      });

      if (error || data?.error) {
        const msg = await getEdgeErrorMessage(error, data);
        throw new Error(msg ? friendlyEdgeMessage(msg) : "Could not generate content. Please try again.");
      }

      const text: string = data?.content || "";
      setGeneratedContent(text);
      setHashtags(data?.hashtags || []);
      setImageUrl(null);
      setImageLook(null);
      toast({ title: "Content generated!", description: "Review and edit the post before saving." });
      if (data?.usage) setUsage(data.usage);
      if (withImage && text && (data?.usage?.image?.remaining ?? 1) > 0) void generateImage(text);
    } catch (err) {
      console.error("Error generating content:", err);
      void refreshUsage();
      toast({ title: "Generation failed", description: describeError(err), variant: "destructive" });
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async (action: "draft" | "scheduled" | "now") => {
    if (!generatedContent.trim()) {
      toast({ title: "No content", description: "Generate or write content first.", variant: "destructive" });
      return;
    }

    if (action === "scheduled" && !scheduledAt) {
      toast({ title: "Pick a date", description: "Select when you want this post published.", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const scheduledFor = action === "now" ? new Date().toISOString() : scheduledAt;
      const hashtagSuffix = hashtags.length > 0 ? "\n\n" + hashtags.map((t) => `#${t}`).join(" ") : "";
      const finalContent = generatedContent + hashtagSuffix;
      const posts = selectedPlatforms.map((platform) => ({
        client_account_id: clientAccountId,
        platform,
        content: finalContent,
        title: topic || "Social Post",
        content_type: "social_post",
        scheduled_for: scheduledFor,
        status: action === "draft" ? "draft" : "scheduled",
        client_approved: action !== "draft",
        metadata: {
          source: "client_composer",
          ai_generated: true,
          topic,
          tone,
          hashtags,
          ...(imageUrl ? { image_url: imageUrl } : {}),
          ...(imageUrl && imageLook?.concept ? { image_concept: imageLook.concept, image_style_id: imageLook.styleId } : {}),
        },
      }));

      const { error } = await supabase.from("content_calendar").insert(posts);
      if (error) throw error;

      const timeLabel = action === "now"
        ? "now"
        : new Date(scheduledFor).toLocaleString();

      toast({
        title: action === "draft" ? "Draft saved" : "Post scheduled",
        description: action === "draft"
          ? `Saved to ${selectedPlatforms.length} platform${selectedPlatforms.length > 1 ? "s" : ""}.`
          : `Post scheduled — it will go live at ${timeLabel}.`,
      });

      setGeneratedContent("");
      setHashtags([]);
      setImageUrl(null);
      setTopic("");
      setScheduledAt("");
    } catch (err) {
      console.error("Error saving post:", err);
      toast({ title: "Save failed", description: "Could not save the post.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  // One body goes to every selected platform, so the strictest limit applies.
  const maxChars = Math.min(
    ...PLATFORMS.filter((p) => selectedPlatforms.includes(p.id)).map((p) => p.maxChars),
    3000,
  );

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Left: Input */}
      <Card className="border-0 bg-muted/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            AI Post Composer
          </CardTitle>
          <CardDescription>
            Describe your topic and let AI create engaging social media content.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {usage && (
            <p className={cn("text-xs", textLeft === 0 ? "text-destructive" : "text-muted-foreground")}>
              {usage.text.remaining} of {usage.text.limit} AI posts and {usage.image.remaining} of {usage.image.limit} AI images left this month · resets {resetLabel}
            </p>
          )}

          {/* Platform Selection */}
          <div className="space-y-2">
            <label className="text-sm font-medium">Platforms</label>
            <div className="flex flex-wrap gap-2">
              {PLATFORMS.map((p) => {
                const Icon = p.icon;
                const selected = selectedPlatforms.includes(p.id);
                return (
                  <button
                    key={p.id}
                    onClick={() => togglePlatform(p.id)}
                    className={cn(
                      "flex items-center gap-2 px-3 py-2 rounded-lg border text-sm font-medium transition-all",
                      selected
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-background hover:bg-muted"
                    )}
                  >
                    <Icon className={cn("h-4 w-4", selected ? p.color : "text-muted-foreground")} />
                    {p.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Topic */}
          <div className="space-y-2">
            <label className="text-sm font-medium">Topic / Description</label>
            <Textarea
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Announce our new service offering for small businesses, highlight the free consultation..."
              className="min-h-[120px] resize-none"
            />
          </div>

          {/* Tone + Word Count */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <label className="text-sm font-medium">Tone</label>
              <Select value={tone} onValueChange={setTone}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TONES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Length</label>
              <Select value={wordCount} onValueChange={setWordCount}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WORD_COUNTS.map((w) => (
                    <SelectItem key={w.value} value={w.value}>
                      {w.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Image option */}
          <label className="flex items-start gap-2.5 cursor-pointer">
            <Checkbox checked={withImage && imageLeft !== 0} disabled={imageLeft === 0} onCheckedChange={(v) => setWithImage(v === true)} className="mt-0.5" />
            <span className="text-sm">
              <span className="font-medium">Also create an image</span>
              <span className="block text-muted-foreground">
                {imageLeft === 0
                  ? `You've used this month's AI images; they reset ${resetLabel}.`
                  : "Built from your post and brand, sized for the platform. You can regenerate or remove it."}
              </span>
            </span>
          </label>

          {/* Generate Button */}
          <Button onClick={handleGenerate} disabled={generating || textLeft === 0} className="w-full gap-2">
            {generating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Generate Content
              </>
            )}
          </Button>
        </CardContent>
      </Card>

      {/* Right: Preview & Actions */}
      <Card className="border-0 bg-muted/30">
        <CardHeader>
          <CardTitle className="text-base">Preview & Edit</CardTitle>
          <CardDescription>
            {generatedContent
              ? `${generatedContent.length} / ${maxChars} characters`
              : "Generated content will appear here"}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Textarea
            value={generatedContent}
            onChange={(e) => setGeneratedContent(e.target.value)}
            placeholder="Your AI-generated content will appear here. You can also type directly..."
            className="min-h-[200px] resize-none"
          />

          {/* Image */}
          {(imageUrl || imageLoading || generatedContent) && (
            <div className="space-y-2">
              {imageLoading ? (
                <div className="flex h-40 items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Creating image…
                </div>
              ) : imageUrl ? (
                <div className="relative">
                  <img src={imageUrl} alt="AI-generated image for this post" className="w-full rounded-lg border object-contain max-h-72 bg-background" />
                  <Button size="icon" variant="secondary" className="absolute right-2 top-2 h-7 w-7" onClick={() => { setImageUrl(null); setImageLook(null); }} aria-label="Remove image">
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ) : null}
              {!imageLoading && generatedContent.trim() && (
                <Button variant="outline" size="sm" className="w-full gap-1.5" disabled={imageLeft === 0} onClick={() => generateImage(generatedContent)}>
                  {imageUrl ? <RefreshCw className="h-3.5 w-3.5" /> : <ImageIcon className="h-3.5 w-3.5" />}
                  {imageUrl ? "Regenerate image" : "Generate image"}
                </Button>
              )}
            </div>
          )}

          {/* Hashtags */}
          {hashtags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {hashtags.map((tag) => (
                <Badge key={tag} variant="secondary" className="text-xs">
                  #{tag}
                </Badge>
              ))}
            </div>
          )}

          {/* Schedule */}
          <div className="space-y-2">
            <label className="text-sm font-medium flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5" />
              Schedule (optional)
            </label>
            <Input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
            />
          </div>

          {/* Action Buttons */}
          <div className="flex gap-3">
            <Button
              variant="outline"
              onClick={() => handleSave("draft")}
              disabled={saving || imageLoading || !generatedContent.trim()}
              className="flex-1 gap-1.5"
            >
              <Save className="h-3.5 w-3.5" />
              Save Draft
            </Button>
            <Button
              onClick={() => handleSave("now")}
              disabled={saving || imageLoading || !generatedContent.trim()}
              className="flex-1 gap-1.5"
            >
              <Send className="h-3.5 w-3.5" />
              Post Now
            </Button>
          </div>
          <div className="flex gap-3">
            <Button
              onClick={() => handleSave("scheduled")}
              disabled={saving || imageLoading || !generatedContent.trim() || !scheduledAt}
              className="w-full gap-1.5"
              variant="secondary"
            >
              <CalendarDays className="h-3.5 w-3.5" />
              Schedule
            </Button>
          </div>

          {generatedContent && (
            <Button
              variant="ghost"
              size="sm"
              className="w-full gap-1.5 text-muted-foreground"
              onClick={() => {
                const hashtagSuffix = hashtags.length > 0 ? "\n\n" + hashtags.map((t) => `#${t}`).join(" ") : "";
                navigator.clipboard.writeText(generatedContent + hashtagSuffix);
                toast({ title: "Copied!", description: "Content copied to clipboard." });
              }}
            >
              <Copy className="h-3.5 w-3.5" />
              Copy to Clipboard
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
