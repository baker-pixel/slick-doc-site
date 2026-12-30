import { encode as encodeBase64 } from "https://deno.land/std@0.190.0/encoding/base64.ts";
import { imageQualityForPlatform, imageSizeForPlatform } from "../social/designer/socialImagePrompt.ts";

export interface GptImageRequestBody {
  model: "gpt-image-2";
  prompt: string;
  n: 1;
  size: string;
  quality: "medium" | "high";
}

// Shared by every gpt-image caller (generate-social-image,
// sync-fill-missing-images, generate-social-images-batch) so size/quality
// selection can't silently drift between them.
export function buildGptImageRequestBody(prompt: string, platform: string): GptImageRequestBody {
  return {
    model: "gpt-image-2",
    prompt,
    n: 1,
    size: imageSizeForPlatform(platform),
    quality: imageQualityForPlatform(platform),
  };
}

/**
 * The same edit as editGptImage, as a JSON body for one line of an OpenAI Batch file
 * (/v1/images/edits accepts JSON with images as data URLs; multipart cannot be batched).
 */
export function buildGptImageEditBody(prompt: string, platform: string, refs: ImageReference[]) {
  return {
    ...buildGptImageRequestBody(prompt, platform),
    images: refs.map((r) => ({ image_url: `data:${r.type};base64,${encodeBase64(r.bytes as unknown as ArrayBuffer)}` })),
  };
}

// Calls gpt-image-2 synchronously and returns the raw base64 image data.
// For callers that submit via the OpenAI Batch API instead (generate-social-
// images-batch), use buildGptImageRequestBody() directly as a JSONL line
// rather than calling this.
export async function generateGptImage(openaiKey: string, prompt: string, platform: string): Promise<string> {
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(buildGptImageRequestBody(prompt, platform)),
  });

  if (!res.ok) {
    const errText = await res.text();
    let msg = `Image generation failed (${res.status})`;
    try { msg = JSON.parse(errText)?.error?.message || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }

  const data = await res.json();
  const b64: string | undefined = data.data?.[0]?.b64_json;
  if (!b64) throw new Error("No image data returned from gpt-image-2");
  return b64;
}

// Decodes a gpt-image-2 base64 result and uploads it to the generated-images
// bucket, returning its public URL. The image is stored exactly as generated.
// (A logo overlay used to be composited here with imagescript; it needed
// ~100-130MB to decode/re-encode and pushed the sync fallback past the edge
// memory limit -- WORKER_RESOURCE_LIMIT -- so it was removed.)
export async function persistGeneratedImage(supabase: any, base64: string, fileName: string): Promise<string> {
  const imageBytes: Uint8Array = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

  const { error: uploadErr } = await supabase.storage
    .from("generated-images")
    .upload(fileName, imageBytes, { contentType: "image/png", upsert: true });
  if (uploadErr) throw new Error(`Storage upload failed: ${uploadErr.message}`);

  const { data: publicData } = supabase.storage.from("generated-images").getPublicUrl(fileName);
  return publicData.publicUrl;
}

export interface ImageReference { bytes: Uint8Array; type: string; name: string }

// gpt-image-2 with reference pictures (the brand logo, real product screens): the model uses them as
// visual sources, so a phone in the scene can show the real app screen instead of an invented one.
// Same canvas and quality as generateGptImage; returns the raw base64 image data.
export async function editGptImage(openaiKey: string, prompt: string, platform: string, refs: ImageReference[]): Promise<string> {
  const form = new FormData();
  form.append("model", "gpt-image-2");
  form.append("prompt", prompt);
  form.append("n", "1");
  form.append("size", imageSizeForPlatform(platform));
  form.append("quality", imageQualityForPlatform(platform));
  for (const r of refs) form.append("image[]", new Blob([r.bytes as unknown as BlobPart], { type: r.type }), r.name);

  const res = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey}` },
    body: form,
    // An edit with several references is slower than a plain generation: bound it so a stalled call
    // fails (and is counted) instead of hanging until the platform kills the function.
    signal: AbortSignal.timeout(110_000),
  });
  if (!res.ok) {
    const errText = await res.text();
    let msg = `Image generation with references failed (${res.status})`;
    try { msg = JSON.parse(errText)?.error?.message || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  const data = await res.json();
  const b64: string | undefined = data.data?.[0]?.b64_json;
  if (!b64) throw new Error("No image data returned from gpt-image-2 edit");
  return b64;
}
