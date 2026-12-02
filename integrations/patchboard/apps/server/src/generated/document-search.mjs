// Generated from native document chunker and index; do not edit. Run node scripts/generate-jazz-document-search.mjs from webui.

// src/features/agent/engine/doc-chunk.ts
var DEFAULT_MAX_CHARS = 1200;
var DEFAULT_OVERLAP = 150;
var DEFAULT_MIN_FRACTION = 1 / 3;
var HEADING_RE = /^#{1,6}\s/;
var SEPARATORS = ["\n", " ", ""];
var splitIntoBlocks = (text) => {
  const blocks = [];
  for (const para of text.split(/\n{2,}/)) {
    let buf = [];
    const flushBuf = () => {
      const t = buf.join("\n").trim();
      if (t) blocks.push({ text: t, heading: HEADING_RE.test(buf[0]) });
      buf = [];
    };
    for (const line of para.split("\n")) {
      if (HEADING_RE.test(line) && buf.length > 0) flushBuf();
      buf.push(line);
    }
    flushBuf();
  }
  return blocks;
};
var splitOversized = (text, maxChars) => {
  if (text.length <= maxChars) return [text];
  for (const sep of SEPARATORS) {
    const parts = sep === "" ? Array.from(text) : text.split(sep);
    if (parts.length < 2) continue;
    const out = [];
    let cur = "";
    for (const part of parts) {
      const candidate = cur ? `${cur}${sep}${part}` : part;
      if (candidate.length <= maxChars) {
        cur = candidate;
        continue;
      }
      if (cur) out.push(cur);
      if (part.length <= maxChars) {
        cur = part;
      } else {
        out.push(...splitOversized(part, maxChars));
        cur = "";
      }
    }
    if (cur) out.push(cur);
    return out;
  }
  return [text];
};
var chunkMarkdown = (markdown, opts = {}) => {
  const maxChars = Math.max(1, opts.maxChars ?? DEFAULT_MAX_CHARS);
  const overlap = Math.max(0, Math.min(opts.overlap ?? DEFAULT_OVERLAP, maxChars - 1));
  const minChars = Math.max(0, Math.min(opts.minChars ?? Math.floor(maxChars * DEFAULT_MIN_FRACTION), maxChars));
  const text = markdown.replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  const blocks = splitIntoBlocks(text);
  const packed = [];
  const startsSection = [];
  let cur = "";
  let curHeading = false;
  const flush = () => {
    if (cur) {
      packed.push(cur);
      startsSection.push(curHeading);
    }
    cur = "";
    curHeading = false;
  };
  for (const block of blocks) {
    if (block.heading && cur.length >= minChars) flush();
    if (block.text.length > maxChars) {
      flush();
      splitOversized(block.text, maxChars).forEach((piece, i) => {
        packed.push(piece);
        startsSection.push(block.heading && i === 0);
      });
      continue;
    }
    if (cur && cur.length + 2 + block.text.length > maxChars) flush();
    if (!cur) curHeading = block.heading;
    cur = cur ? `${cur}

${block.text}` : block.text;
  }
  flush();
  return packed.map((chunk, index) => {
    if (index === 0 || overlap === 0 || startsSection[index]) return { index, text: chunk };
    return { index, text: `${packed[index - 1].slice(-overlap)}

${chunk}` };
  });
};

// src/features/board/search/doc-index.ts
import { count, create, insert, search } from "@orama/orama";
var SCHEMA = { text: "string" };
var asText = (value) => typeof value === "string" ? value : "";
var DocChunkIndex = class {
  db = create({ schema: SCHEMA });
  /** Drop and rebuild from a board's chunks (the derived-model load/refresh path). */
  async rebuild(chunks) {
    this.db = create({ schema: SCHEMA });
    for (const c of chunks) {
      await insert(this.db, { id: c.chunkId, text: c.text, docId: c.docId, docTitle: c.docTitle });
    }
  }
  /** Ranked full-text query → the top matching chunks with their doc metadata. */
  async query(term, limit = 6) {
    if (!term.trim()) return [];
    const res = await search(this.db, { term, limit });
    return res.hits.map((h) => ({
      chunkId: String(h.document.id),
      docId: asText(h.document.docId),
      docTitle: asText(h.document.docTitle),
      text: asText(h.document.text)
    }));
  }
  /** Number of indexed chunks (0 = no docs → the tool isn't offered). */
  count() {
    return count(this.db);
  }
};
export {
  DocChunkIndex,
  chunkMarkdown
};
