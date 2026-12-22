export type AgentStatus = "idle" | "running" | "complete" | "queued" | "error";

export interface AgentInfo {
  id: string;
  name: string;
  description: string;
  status: AgentStatus;
}

export interface OutputData {
  outline: string;
  script: string;
  assessment: string;
  package: string;
}

export interface RawAgentOutputs {
  /** Screens edited by hand in the SCORM editor. When present, they replace the screens built from the other outputs. */
  slidesOverride?: unknown[];
  research?: string;
  architect: string;
  writer: string;
  visual: string;
  /** JSON map of topic title to a drawn SVG visual, produced from the script's references to diagrams and images. */
  diagrams?: string;
  animation?: string;
  youtube?: string;
  compliance?: string;
  assessment: string;
  quality?: string;
  voice?: string;
  assembly?: string;
  "final-qa"?: string;
  avatar?: string;
  heygenVideos?: string;
  narrativeScenes?: string; // JSON string of TopicNarrative[] for image-based learning
  flipbookHTML?: string; // Generated interactive HTML flipbook
}

export const AGENTS: Omit<AgentInfo, "status">[] = [
  { id: "research", name: "Research Agent", description: "Extracts key themes, knowledge areas, and learning objectives" },
  { id: "architect", name: "Content Architect Agent", description: "Structures modules with Bloom's taxonomy alignment" },
  { id: "writer", name: "Writer Agent", description: "Produces instructional scripts in conversational tone" },
  { id: "visual", name: "Visual Design Agent", description: "Generates slide layouts, diagrams, and infographics" },
  { id: "visual-narrative", name: "Visual Narrative Agent", description: "Creates multi-scene image narratives for image-based learning" },
  { id: "animation", name: "Animation Agent", description: "Creates motion graphics and interactive elements" },
  { id: "youtube", name: "YouTube Agent", description: "Finds top videos per module topic by views and relevance" },
  { id: "compliance", name: "Compliance Agent", description: "Validates accessibility and regulatory compliance" },
  { id: "assessment", name: "Assessment Agent", description: "Builds quizzes, scenarios, and rubrics" },
  { id: "quality", name: "Quality Reviewer Agent", description: "Scores instructional quality and revises weak content before packaging" },
  { id: "voice", name: "Voice & Narration Agent", description: "Generates voice scripts and audio narration" },
  { id: "heygen", name: "Avatar Video Agent", description: "Renders avatar-led talking-head videos per module (video mode only)" },
  { id: "assembly", name: "Final Assembly Agent", description: "Packages SCORM/xAPI-compliant course output" },
  { id: "final-qa", name: "Final QA Agent", description: "Validates output against input, identifies issues, and auto-fixes problems" },
];

export const SAMPLE_TITLE = "";
export const SAMPLE_NOTES = "";
