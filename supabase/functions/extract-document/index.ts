import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { MIN_PICTURE_BYTES, imagesInPartOrder, relsPathFor } from "./documentImages.ts";
import { docxContent } from "./documentText.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

// Mime types Gemini can ingest directly via image_url (PDFs + images)
const GEMINI_SUPPORTED = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Strip XML tags and decode common entities
function stripXml(xml: string): string {
  // Insert spaces between adjacent tags so words don't smush
  const text = xml
    .replace(/<\/(a:p|w:p|a:br|w:br|a:tab)>/g, "$&\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
  return text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

async function extractFromZipXml(
  bytes: Uint8Array,
  matcher: (path: string) => boolean,
  sortFn?: (a: string, b: string) => number,
): Promise<string> {
  // Use Deno's built-in via a minimal unzip — fall back to fflate from esm.sh
  const { unzipSync, strFromU8 } = await import("https://esm.sh/fflate@0.8.2");
  const files = unzipSync(bytes);
  const paths = Object.keys(files).filter(matcher);
  if (sortFn) paths.sort(sortFn);
  const parts: string[] = [];
  for (const p of paths) {
    const xml = strFromU8(files[p]);
    const text = stripXml(xml);
    if (text) parts.push(text);
  }
  return parts.join("\n\n");
}

async function extractPptx(bytes: Uint8Array): Promise<string> {
  return extractFromZipXml(
    bytes,
    (p) => /^ppt\/slides\/slide\d+\.xml$/.test(p),
    (a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/)![1], 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/)![1], 10);
      return na - nb;
    },
  );
}

// Pictures in a .docx or .pptx, in the order they appear. Each is returned as a data URL.
const MAX_DOCUMENT_IMAGES = 30;
const MAX_DOCUMENT_IMAGE_BYTES = 12 * 1024 * 1024; // total, before base64

function bytesToBase64(data: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < data.length; i += chunk) {
    bin += String.fromCharCode(...data.subarray(i, i + chunk));
  }
  return btoa(bin);
}

interface ExtractedImage {
  name: string;
  mimeType: string;
  dataUrl: string;
  sectionNumber: number | null;
  sectionTitle: string;
  /** Word only: the line of the returned text the picture is anchored to. */
  line?: number;
  position?: "before" | "in";
}

// PowerPoint: pictures in slide order. Slides carry no "Slide N" headings in their text.
async function extractPptxImages(bytes: Uint8Array): Promise<ExtractedImage[]> {
  const { unzipSync, strFromU8 } = await import("https://esm.sh/fflate@0.8.2");
  const files = unzipSync(bytes);
  const parts = Object.keys(files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort((a, b) => parseInt(a.match(/slide(\d+)\.xml/)![1], 10) - parseInt(b.match(/slide(\d+)\.xml/)![1], 10));
  const out: ExtractedImage[] = [];
  let totalBytes = 0;
  for (const part of parts) {
    const relsFile = files[relsPathFor(part)];
    const refs = imagesInPartOrder(part, strFromU8(files[part]), relsFile ? strFromU8(relsFile) : "");
    for (const ref of refs) {
      if (out.length >= MAX_DOCUMENT_IMAGES) return out;
      const data = files[ref.path];
      if (!data || data.length < MIN_PICTURE_BYTES) continue;
      if (totalBytes + data.length > MAX_DOCUMENT_IMAGE_BYTES) return out;
      totalBytes += data.length;
      out.push({
        name: ref.path.split("/").pop() || ref.path,
        mimeType: ref.mimeType,
        dataUrl: `data:${ref.mimeType};base64,${bytesToBase64(data)}`,
        sectionNumber: null,
        sectionTitle: "",
      });
    }
  }
  return out;
}

// Word: the text exactly as written, and every picture with the line of that text it sits at.
async function extractDocx(bytes: Uint8Array): Promise<{ text: string; images: ExtractedImage[] }> {
  const { unzipSync, strFromU8 } = await import("https://esm.sh/fflate@0.8.2");
  const files = unzipSync(bytes);
  const part = "word/document.xml";
  if (!files[part]) return { text: "", images: [] };
  const relsFile = files[relsPathFor(part)];
  const content = docxContent(strFromU8(files[part]), relsFile ? strFromU8(relsFile) : "", part);
  const images: ExtractedImage[] = [];
  let totalBytes = 0;
  for (const ref of content.pictures) {
    if (images.length >= MAX_DOCUMENT_IMAGES) break;
    const data = files[ref.path];
    if (!data || data.length < MIN_PICTURE_BYTES) continue;
    if (totalBytes + data.length > MAX_DOCUMENT_IMAGE_BYTES) break;
    totalBytes += data.length;
    images.push({
      name: ref.path.split("/").pop() || ref.path,
      mimeType: ref.mimeType,
      dataUrl: `data:${ref.mimeType};base64,${bytesToBase64(data)}`,
      sectionNumber: ref.sectionNumber,
      sectionTitle: ref.sectionTitle,
      line: ref.line,
      position: ref.position,
    });
  }
  return { text: content.text, images };
}

async function extractXlsx(bytes: Uint8Array): Promise<string> {
  // Pull shared strings + sheet cell text
  const { unzipSync, strFromU8 } = await import("https://esm.sh/fflate@0.8.2");
  const files = unzipSync(bytes);
  const parts: string[] = [];
  if (files["xl/sharedStrings.xml"]) {
    parts.push(stripXml(strFromU8(files["xl/sharedStrings.xml"])));
  }
  for (const p of Object.keys(files)) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(p)) {
      parts.push(stripXml(strFromU8(files[p])));
    }
  }
  return parts.join("\n\n");
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { fileBase64, fileName, mimeType } = await req.json();
    const apiKey = Deno.env.get("LOVABLE_API_KEY");

    if (!fileBase64 || !fileName) {
      throw new Error("Missing fileBase64 or fileName");
    }

    const lowerName = (fileName as string).toLowerCase();

    // === Office formats: parse ZIP/XML directly ===
    if (lowerName.endsWith(".pptx") || lowerName.endsWith(".docx") || lowerName.endsWith(".xlsx")) {
      try {
        const bytes = base64ToUint8Array(fileBase64);
        let text = "";
        let images: ExtractedImage[] = [];
        if (lowerName.endsWith(".docx")) {
          const docx = await extractDocx(bytes);
          text = docx.text;
          images = docx.images;
        } else if (lowerName.endsWith(".pptx")) {
          // Pictures are read separately; a failure there must not stop the text.
          try {
            images = await extractPptxImages(bytes);
          } catch (imgErr) {
            console.error("Document image extract error:", imgErr);
          }
          text = await extractPptx(bytes);
        } else {
          text = await extractXlsx(bytes);
        }

        if (!text || text.length < 10) {
          return new Response(JSON.stringify({
            text: "",
            unsupported: true,
            message: `Could not extract readable text from ${fileName}. Please paste the key content manually.`,
          }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
        }

        return new Response(JSON.stringify({ text, images }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (e) {
        console.error("Office extract error:", e);
        return new Response(JSON.stringify({
          text: "",
          unsupported: true,
          message: `Failed to read ${fileName}. Please paste the content manually.`,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // === Legacy .ppt/.doc/.xls — not supported ===
    if (lowerName.endsWith(".ppt") || lowerName.endsWith(".doc") || lowerName.endsWith(".xls")) {
      return new Response(JSON.stringify({
        text: "",
        unsupported: true,
        message: `Legacy ${fileName.split(".").pop()?.toUpperCase()} files aren't supported. Please save as .pptx/.docx/.xlsx and re-upload, or paste content directly.`,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // === PDF extraction - try pdfparse first, fallback to Gemini ===
    if (mimeType === "application/pdf") {
      try {
        // Try server-side PDF text extraction using pdfjs
        const { getDocument } = await import("https://esm.sh/pdfjs-dist@4.0.269");
        const bytes = base64ToUint8Array(fileBase64);
        const pdf = await getDocument({ data: bytes }).promise;
        const textContent: string[] = [];

        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const text = await page.getTextContent();
          const pageText = text.items
            .map((item: any) => item.str || "")
            .join(" ");
          if (pageText.trim()) {
            textContent.push(pageText);
          }
        }

        const extractedText = textContent.join("\n\n");

        if (extractedText.trim().length > 50) {
          const wordCount = (extractedText.match(/\b[\w''-]+\b/g) || []).length;
          const estimatedMinutes = Math.ceil(wordCount / 130);
          console.log(`[PDF Extraction - Server-side] File: ${fileName}, Words: ${wordCount}, Estimated minutes: ${estimatedMinutes}`);

          return new Response(JSON.stringify({
            text: extractedText,
            extractedWordCount: wordCount,
            estimatedMinutes: estimatedMinutes,
            method: "pdfjs-server-side"
          }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      } catch (pdfErr) {
        console.warn("Server-side PDF extraction failed, falling back to Gemini:", pdfErr);
        // Fall through to Gemini
      }
    }

    // === Fallback: PDF / images via Gemini multimodal ===
    const isGeminiSupported = GEMINI_SUPPORTED.some((t) => mimeType?.startsWith(t));
    if (!isGeminiSupported) {
      return new Response(JSON.stringify({
        text: "",
        unsupported: true,
        message: `Cannot extract text from ${fileName} automatically. Please paste content directly.`,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (!apiKey) throw new Error("LOVABLE_API_KEY is not set");

    if (fileBase64.length > 10_000_000) {
      return new Response(JSON.stringify({
        text: "",
        unsupported: true,
        message: `File is too large for automatic extraction. Please paste the key content manually.`,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          {
            role: "system",
            content: "You are a comprehensive document content extractor. Your task is to extract EVERY SINGLE WORD and EVERY PIECE OF TEXT from the uploaded document. Do not skip, summarize, or condense any content. Preserve all structure: headings, subheadings, body text, bullet points, numbered lists, tables (as markdown), captions, footnotes, and any other text visible. Output the complete extracted content with NO commentary, NO filtering, NO summaries. Include all pages completely.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: `This is a ${fileName} file with potentially multiple pages and dense content. Extract EVERY WORD AND EVERY LINE of text from this entire document. Do not truncate, do not summarize, do not skip any content. Return the COMPLETE text preserving structure and formatting. Include every single page.` },
              { type: "image_url", image_url: { url: `data:${mimeType};base64,${fileBase64}` } },
            ],
          },
        ],
        temperature: 0.1,
        max_tokens: 16000,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("AI gateway error:", errText);
      throw new Error("Failed to extract document text");
    }

    const rawText = await response.text();

    // Log raw response for debugging
    console.log(`[PDF Extraction - Raw Response] Length: ${rawText.length}, First 500 chars:`, rawText.substring(0, 500));

    let data;
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      console.error("Failed to parse AI response, length:", rawText.length, "Error:", parseErr);
      const contentMatch = rawText.match(/"content"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      if (contentMatch) {
        return new Response(JSON.stringify({ text: contentMatch[1].replace(/\\n/g, "\n").replace(/\\"/g, '"') }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      throw new Error("Failed to parse AI response - document may be too large.");
    }

    const text = data.choices?.[0]?.message?.content || "";

    // Log extraction metrics for debugging duration mismatch issues
    const wordCount = (text.match(/\b[\w''-]+\b/g) || []).length;
    const estimatedMinutes = Math.ceil(wordCount / 130);
    console.log(`[PDF Extraction] File: ${fileName}, Words: ${wordCount}, Estimated minutes: ${estimatedMinutes}`);

    // CRITICAL: If extraction seems truncated, log warning
    if (wordCount < 200 && fileName.toLowerCase().endsWith('.pdf')) {
      console.warn(`[PDF Extraction WARNING] Suspiciously low word count (${wordCount}) for PDF - may be truncated`);
    }

    return new Response(JSON.stringify({
      text,
      extractedWordCount: wordCount,
      estimatedMinutes: estimatedMinutes
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Unknown error";
    console.error("extract-document error:", msg);
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
