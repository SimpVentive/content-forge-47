import React, { useState, useEffect, useCallback } from "react";
import { Download, Loader2, Image as ImageIcon, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { EXPLAINER_INFOGRAPHIC_SYSTEM_PROMPT, assessInfographicSvg, buildInfographicUserPrompt, normalizeInfographicSvg } from "@/lib/infographicQuality";

interface InfographicPreviewProps {
  archRaw: string;
  visualRaw: string;
}

function tryParseJSON(raw: string): any | null {
  try { return JSON.parse(raw); } catch {
    const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (match) { try { return JSON.parse(match[1].trim()); } catch { return null; } }
    return null;
  }
}

function extractSVG(text: string): string {
  // Try to extract SVG from the response
  const svgMatch = text.match(/<svg[\s\S]*?<\/svg>/i);
  if (svgMatch) return svgMatch[0];
  // Try markdown code block
  const codeMatch = text.match(/```(?:svg|xml)?\s*([\s\S]*?)```/);
  if (codeMatch) {
    const inner = codeMatch[1].trim();
    const innerSvg = inner.match(/<svg[\s\S]*?<\/svg>/i);
    if (innerSvg) return innerSvg[0];
  }
  return "";
}

interface InfographicData {
  moduleTitle: string;
  layoutType: string;
  topics: string[];
  svg: string;
  loading: boolean;
  error: boolean;
}

export const InfographicPreview: React.FC<InfographicPreviewProps> = ({ archRaw, visualRaw }) => {
  const [infographics, setInfographics] = useState<InfographicData[]>([]);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });

  const arch = tryParseJSON(archRaw);
  const visual = tryParseJSON(visualRaw);

  const getModules = useCallback(() => {
    let modules: any[] = [];
    if (arch?.modules) modules = arch.modules;
    else if (arch?.course_structure?.modules) modules = arch.course_structure.modules;
    else if (Array.isArray(arch)) modules = arch;

    const visualModules = visual?.modules || [];

    return modules.map((mod: any, i: number) => {
      const title = mod.module_title || mod.title || mod.name || `Module ${i + 1}`;
      const topics = (mod.topics || mod.sections || mod.key_topics || [])
        .map((t: any) => (typeof t === "string" ? t : t.title || t.topic || t.name || ""));
      const vm = visualModules[i];
      const layoutType = vm?.slide_layout || vm?.infographic_description || "Standard Layout";
      const storedSvg = extractSVG(String(vm?.infographic_svg || vm?.generated_infographic_svg || vm?.infographic_description || ""));
      return { title, topics, layoutType, storedSvg };
    });
  }, [archRaw, visualRaw]);

  const generateOne = useCallback(async (mod: { title: string; topics: string[]; layoutType: string }) => {
    const prompt = buildInfographicUserPrompt({ moduleTitle: mod.title, points: mod.topics });
    let best = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const { data, error } = await supabase.functions.invoke("claude", {
        body: {
          systemPrompt: EXPLAINER_INFOGRAPHIC_SYSTEM_PROMPT,
          userMessage: attempt
            ? `${prompt}\nYour previous diagram was too sparse or had tiny text. Use bold sans-serif text (body >= 20px, headings >= 26px), rich visual cards, and fill 85% of the canvas.`
            : prompt,
        },
      });
      if (error || data?.error) continue;
      const extracted = extractSVG(data.text || "");
      if (!extracted) continue;
      best = extracted;
      if (assessInfographicSvg(extracted).ok) break;
    }
    return best ? normalizeInfographicSvg(best) : "";
  }, []);

  useEffect(() => {
    const modules = getModules();
    if (modules.length === 0 || infographics.length > 0) return;

    setGenerating(true);
    setProgress({ current: 0, total: modules.length });

    const initial = modules.map((m) => {
      const usableStored = m.storedSvg && assessInfographicSvg(m.storedSvg).ok;
      return {
        moduleTitle: m.title,
        layoutType: m.layoutType,
        topics: m.topics,
        svg: usableStored ? normalizeInfographicSvg(m.storedSvg) : "",
        loading: !usableStored,
        error: false,
      };
    });
    setInfographics(initial);

    // Generate sequentially for modules without a passing stored infographic
    const generateAll = async () => {
      for (let i = 0; i < modules.length; i++) {
        setProgress({ current: i + 1, total: modules.length });
        if (modules[i].storedSvg && assessInfographicSvg(modules[i].storedSvg).ok) continue;
        try {
          const svg = await generateOne(modules[i]);
          setInfographics((prev) => prev.map((inf, j) =>
            j === i ? { ...inf, loading: false, svg, error: !svg } : inf
          ));
        } catch {
          setInfographics((prev) => prev.map((inf, j) =>
            j === i ? { ...inf, loading: false, error: true } : inf
          ));
        }
      }
      setGenerating(false);
    };

    generateAll();
  }, [archRaw, visualRaw]);

  const handleRegenerate = async (index: number) => {
    const target = infographics[index];
    if (!target || target.loading) return;
    setInfographics((prev) => prev.map((inf, j) => (j === index ? { ...inf, loading: true, error: false } : inf)));
    try {
      const svg = await generateOne({ title: target.moduleTitle, topics: target.topics, layoutType: target.layoutType });
      setInfographics((prev) => prev.map((inf, j) => (j === index ? { ...inf, loading: false, svg: svg || inf.svg, error: !svg } : inf)));
    } catch {
      setInfographics((prev) => prev.map((inf, j) => (j === index ? { ...inf, loading: false, error: true } : inf)));
    }
  };

  const downloadSVG = (svg: string, title: string) => {
    const blob = new Blob([svg], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/\s+/g, "_")}_infographic.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const completedCount = infographics.filter((i) => i.svg).length;

  if (infographics.length === 0) return null;

  return (
    <div className="space-y-4 mt-6">
      <div className="flex items-center justify-between">
        <h3 className="text-[16px] font-bold text-foreground flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-primary" />
          AI-Generated Infographics
          <span className="text-[11px] font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
            {completedCount} assets
          </span>
        </h3>
        {generating && (
          <span className="text-[12px] font-semibold text-primary flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Generating infographic {progress.current} of {progress.total}...
          </span>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {infographics.map((inf, i) => (
          <div key={i} className="overflow-hidden rounded-[24px] border border-slate-200 bg-white shadow-[0_18px_42px_rgba(15,23,42,0.06)]">
            <div className="border-b border-slate-200 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-[900] tracking-tight text-slate-900">{inf.moduleTitle}</p>
                  <p className="truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-[#4b6592]">{inf.layoutType}</p>
                </div>
                <span className="shrink-0 rounded-full bg-[#e8eef9] px-2.5 py-1 text-[10px] font-[900] uppercase tracking-[0.14em] text-[#355fa8]">
                  Infographic
                </span>
              </div>
            </div>
            <div className="relative bg-slate-100 p-4">
              {inf.loading ? (
                <div className="flex aspect-[3/2] w-full items-center justify-center rounded-[18px] border border-slate-200 bg-primary/10 animate-pulse">
                  <Loader2 className="w-6 h-6 text-primary animate-spin" />
                </div>
              ) : inf.svg ? (
                <>
                  <div
                    className="aspect-[3/2] w-full overflow-hidden rounded-[18px] border border-slate-200 bg-white p-3 shadow-[0_18px_44px_rgba(15,23,42,0.08)] [&_svg]:block [&_svg]:h-full [&_svg]:w-full [&_svg]:max-h-full [&_svg]:max-w-full"
                    dangerouslySetInnerHTML={{ __html: inf.svg }}
                  />
                  <div className="absolute right-7 top-7 flex items-center gap-1.5">
                    <button
                      onClick={() => handleRegenerate(i)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white/90 shadow-sm transition-all hover:bg-white"
                      title="Regenerate infographic"
                      type="button"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-foreground" />
                    </button>
                    <button
                      onClick={() => downloadSVG(inf.svg, inf.moduleTitle)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white/90 shadow-sm transition-all hover:bg-white"
                      title="Download SVG"
                      type="button"
                    >
                      <Download className="w-3.5 h-3.5 text-foreground" />
                    </button>
                  </div>
                </>
              ) : inf.error ? (
                <div className="flex aspect-[3/2] w-full items-center justify-center rounded-[18px] border border-red-200 bg-red-50">
                  <p className="text-[12px] text-red-500">Failed to generate</p>
                </div>
              ) : null}
            </div>
            <div className="border-t border-slate-200 px-4 py-3">
              <p className="text-[12px] leading-relaxed text-slate-600">
                Previewing the generated module visual at readable scale. Download keeps the full SVG for reuse.
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

