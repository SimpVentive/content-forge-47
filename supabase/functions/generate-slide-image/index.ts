/**
 * Image Generation Edge Function — provider chain with hard time limits.
 *
 * Active default: Lovable AI Gateway (openai/gpt-image-2.5-sunburst).
 * Legacy direct providers (OpenAI / Black Forest Labs) are kept in place so
 * switching back to OpenAI only requires setting IMAGE_PROVIDER=openai or
 * changing DEFAULT_PROVIDER below.
 *
 * Response shape: { imageDataUrl, mimeType, provider }.
 */

import type {} from "../_shared/ai-gateway/models.d.ts";
import { GatewayError, generateImage } from "npm:@lovable.dev/ai-gateway";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const DEFAULT_PROVIDER = "lovable";
const OPENAI_TIMEOUT_MS = 70_000;
const BFL_TIMEOUT_MS = 40_000;

type GatewayImageSize = "1024x1024" | "1536x1024" | "1024x1536" | "auto";

function normalizeGatewaySize(size: string): GatewayImageSize {
  if (size === "1536x1024" || size === "1792x1024") return "1536x1024";
  if (size === "1024x1536" || size === "1024x1792") return "1024x1536";
  if (size === "auto") return "auto";
  return "1024x1024";
}

async function lovableAI(prompt: string, size: string): Promise<string> {
  const result = await generateImage({
    model: "openai/gpt-image-2.5-sunburst",
    prompt,
    n: 1,
    size: normalizeGatewaySize(size),
    quality: "medium",
    output_format: "png",
  });
  const first = result.data?.[0];
  if (first?.b64_json) {
    const mime = result.output_format ? `image/${result.output_format}` : "image/png";
    return `data:${mime};base64,${first.b64_json}`;
  }
  if (first?.url) {
    const res = await fetch(first.url);
    if (!res.ok) throw new Error(`image download HTTP ${res.status}`);
    const mime = res.headers.get("content-type") || "image/png";
    return `data:${mime};base64,${toBase64(await res.arrayBuffer())}`;
  }
  throw new Error("Lovable AI returned no image");
}

function enhancePrompt(prompt: string, style: string, altText: string, moduleTitle: string, topicTitle: string): string {
  const softened = String(prompt).replace(
    /\b(violence|violent|blood|bloody|injury|weapon|weapons|gun|explosion|fight|attack|hazard|danger|accident|emergency)\b/gi,
    "workplace safety concern",
  );
  return [
    "Create an original, high-quality corporate training image.",
    moduleTitle ? `Module: ${moduleTitle}.` : "",
    topicTitle ? `Topic: ${topicTitle}.` : "",
    `Visual style: ${style || "realistic-office"}.`,
    altText ? `Accessibility description: ${altText}.` : "",
    "No logos, no watermarks, no copyrighted characters, no visible trademarks, no text overlays.",
    "Contemporary corporate training aesthetic: diverse people, realistic lighting, professional composition.",
    softened,
  ].filter(Boolean).join(" ");
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

async function fetchAsDataUrl(url: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`image download HTTP ${res.status}`);
  const mime = res.headers.get("content-type") || "image/jpeg";
  return `data:${mime};base64,${toBase64(await res.arrayBuffer())}`;
}

async function openAI(prompt: string, size: string): Promise<string> {
  const key = Deno.env.get("OPENAI_API_KEY");
  if (!key) throw new Error("OPENAI_API_KEY not set");
  const model = Deno.env.get("OPENAI_IMAGE_MODEL") || "gpt-image-2";
  const signal = AbortSignal.timeout(OPENAI_TIMEOUT_MS);
  const body: Record<string, unknown> = { model, prompt, n: 1, size };
  if (model.startsWith("gpt-image")) body.quality = "medium";
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  const data = await res.json();
  const first = data?.data?.[0];
  if (first?.b64_json) return `data:image/png;base64,${first.b64_json}`;
  if (first?.url) return fetchAsDataUrl(first.url, signal);
  throw new Error("OpenAI returned no image");
}

async function bfl(prompt: string): Promise<string> {
  const key = Deno.env.get("BFL_API_KEY");
  if (!key) throw new Error("BFL_API_KEY not set");
  const deadline = Date.now() + BFL_TIMEOUT_MS;
  const signal = AbortSignal.timeout(BFL_TIMEOUT_MS);
  const submit = await fetch("https://api.bfl.ai/v1/flux-pro-1.1", {
    method: "POST",
    headers: { "x-key": key, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ prompt, width: 1024, height: 768 }),
    signal,
  });
  if (!submit.ok) throw new Error(`BFL submit ${submit.status}: ${(await submit.text().catch(() => "")).slice(0, 200)}`);
  const { id, polling_url } = await submit.json();
  const pollUrl = polling_url || `https://api.bfl.ai/v1/get_result?id=${id}`;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const poll = await fetch(pollUrl, { headers: { "x-key": key, accept: "application/json" }, signal });
    const data = await poll.json().catch(() => ({}));
    if (data?.status === "Ready" && data?.result?.sample) return fetchAsDataUrl(data.result.sample, signal);
    if (["Error", "Failed", "Request Moderated", "Content Moderated"].includes(data?.status)) throw new Error(`BFL ${data.status}`);
  }
  throw new Error("BFL timed out");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON in request body" }, 400); }
  const { prompt, style, altText, moduleTitle, topicTitle, size } = body ?? {};
  if (!prompt || typeof prompt !== "string" || !prompt.trim()) return json({ error: "prompt is required" }, 400);

  const enhanced = enhancePrompt(
    prompt,
    typeof style === "string" ? style : "",
    typeof altText === "string" ? altText : "",
    typeof moduleTitle === "string" ? moduleTitle : "",
    typeof topicTitle === "string" ? topicTitle : "",
  );
  const requestedSize = typeof size === "string" && size ? size : "1024x1024";
  const activeProvider = (Deno.env.get("IMAGE_PROVIDER") || DEFAULT_PROVIDER).toLowerCase();

  if (activeProvider === "lovable") {
    try {
      const imageDataUrl = await lovableAI(enhanced, requestedSize);
      console.log("[Image Generation] ✓ lovable-ai");
      return json({ imageDataUrl, mimeType: imageDataUrl.slice(5, imageDataUrl.indexOf(";")), provider: "lovable-ai" });
    } catch (error: unknown) {
      if (error instanceof GatewayError) {
        console.error("[Image Generation] lovable-ai GatewayError:", {
          code: error.code,
          httpStatus: error.httpStatus,
          outcome: error.outcome,
          recovery: error.recovery,
          remote: error.remote,
          ids: error.ids,
          message: error.message,
        });
        const status = error.httpStatus && error.httpStatus >= 400 && error.httpStatus < 600 ? error.httpStatus : 502;
        return json({ error: error.message || "Lovable AI image generation failed" }, status);
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[Image Generation] lovable-ai failed: ${message}`);
      return json({ error: `Image generation failed — lovable-ai: ${message}` }, 502);
    }
  }

  const errors: string[] = [];
  const providers: Array<[string, () => Promise<string>]> = [
    ["openai", () => openAI(enhanced, requestedSize)],
    ["bfl", () => bfl(enhanced)],
  ];
  for (const [name, run] of providers) {
    try {
      const imageDataUrl = await run();
      console.log(`[Image Generation] ✓ ${name}`);
      return json({ imageDataUrl, mimeType: imageDataUrl.slice(5, imageDataUrl.indexOf(";")), provider: name });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[Image Generation] ${name} failed: ${message}`);
      errors.push(`${name}: ${message}`);
    }
  }
  return json({ error: `Image generation failed — ${errors.join(" | ")}` }, 502);
});
