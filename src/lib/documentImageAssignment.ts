// "Use uploaded document without change": places the pictures from the uploaded document
// on the topics, in the order they appear, and decides what the other topics get.
//
// - useDocumentImages: put the document's pictures on the topics, first picture to first topic.
// - useAiImages: topics that still have no picture keep their AI-generated image.
//   When it is off, those topics get no picture at all.

export interface DocumentPicture {
  name: string;
  mimeType: string;
  dataUrl: string;
}

export interface DocumentImagePolicy {
  useDocumentImages: boolean;
  useAiImages: boolean;
}

export interface TopicVisualLike {
  topic_title?: string;
  image_needed?: boolean;
  image_approved?: boolean;
  image_source?: string;
  generated_image_data_url?: string;
  generated_image_mime_type?: string;
  document_image_name?: string;
  [key: string]: unknown;
}

export interface ModuleVisualLike {
  topic_visuals?: TopicVisualLike[];
}

export interface DocumentImageResult {
  /** Topics that received a document picture. */
  placed: number;
  /** Document pictures that had no topic left to go on. */
  unused: number;
  /** Topics that will get no picture because AI pictures are off. */
  withoutPicture: number;
  /** Which picture went to which topic, in order, for the pipeline log. */
  assignments: { topic: string; picture: string }[];
}

export function applyDocumentPictures(
  modules: ModuleVisualLike[],
  pictures: DocumentPicture[],
  policy: DocumentImagePolicy,
): DocumentImageResult {
  const topics: TopicVisualLike[] = [];
  for (const mod of modules) {
    for (const tv of Array.isArray(mod?.topic_visuals) ? mod.topic_visuals : []) {
      if (tv && typeof tv === "object") topics.push(tv);
    }
  }

  let next = 0;
  let placed = 0;
  let withoutPicture = 0;
  const assignments: { topic: string; picture: string }[] = [];
  for (const tv of topics) {
    if (policy.useDocumentImages && next < pictures.length) {
      const picture = pictures[next++];
      tv.generated_image_data_url = picture.dataUrl;
      tv.generated_image_mime_type = picture.mimeType;
      tv.document_image_name = picture.name;
      tv.image_source = "document";
      tv.image_approved = true;
      tv.image_needed = false;
      placed++;
      assignments.push({ topic: String(tv.topic_title || `Topic ${placed}`), picture: picture.name });
      continue;
    }
    if (!policy.useAiImages) {
      tv.image_needed = false;
      withoutPicture++;
    }
  }

  return { placed, unused: Math.max(0, pictures.length - next), withoutPicture, assignments };
}

/**
 * The same JSON with every embedded picture (data: URL) removed. Used for agent prompts,
 * which must not carry image bytes: a few pictures add millions of tokens.
 */
export function stripImageData(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json), (key, value) =>
      (key === "generated_image_data_url" || key === "dataUrl") && typeof value === "string" && value.startsWith("data:")
        ? undefined
        : value,
    );
  } catch {
    return json;
  }
}
