import { deflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { PDFParse } from "pdf-parse";
import {
  extractResumeText,
  normalizeResumeText,
  ResumeParserError,
} from "./resume-parser";

function makePdf(text: string) {
  const stream = `BT /F1 16 Tf 72 720 Td (${text.replace(/[\\()]/g, "\\$&")}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream`,
  ];
  const chunks = [Buffer.from("%PDF-1.4\n", "ascii")];
  const offsets = [0];
  let currentOffset = chunks[0].byteLength;

  objects.forEach((body, index) => {
    offsets.push(currentOffset);
    const object = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, "ascii");
    chunks.push(object);
    currentOffset += object.byteLength;
  });

  const xrefOffset = currentOffset;
  const xrefEntries = ["0000000000 65535 f \n"];
  for (const offset of offsets.slice(1)) {
    xrefEntries.push(`${String(offset).padStart(10, "0")} 00000 n \n`);
  }
  chunks.push(Buffer.from(
    `xref\n0 ${objects.length + 1}\n${xrefEntries.join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
    "ascii",
  ));
  return Buffer.concat(chunks);
}

function crc32(buffer: Buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries: Array<{ name: string; contents: string }>) {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const contents = Buffer.from(entry.contents, "utf8");
    const compressed = deflateRawSync(contents);
    const checksum = crc32(contents);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x21, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.byteLength, 18);
    localHeader.writeUInt32LE(contents.byteLength, 22);
    localHeader.writeUInt16LE(name.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, name, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x21, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.byteLength, 20);
    centralHeader.writeUInt32LE(contents.byteLength, 24);
    centralHeader.writeUInt16LE(name.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralParts.push(centralHeader, name);
    localOffset += localHeader.byteLength + name.byteLength + compressed.byteLength;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.byteLength, 12);
  end.writeUInt32LE(localOffset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, end]);
}

function makeDocx(text: string) {
  const paragraphs = text.split("\n").map((line) => {
    const escapedText = line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `<w:p><w:r><w:t>${escapedText}</w:t></w:r></w:p>`;
  }).join("");
  return makeZip([
    {
      name: "[Content_Types].xml",
      contents: "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>",
    },
    {
      name: "_rels/.rels",
      contents: "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>",
    },
    {
      name: "word/document.xml",
      contents: `<?xml version=\"1.0\" encoding=\"UTF-8\"?><w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>${paragraphs}</w:body></w:document>`,
    },
  ]);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resume text extraction", () => {
  it("extracts text from a small synthetic PDF with the pdf-parse v2 API", async () => {
    await expect(extractResumeText(makePdf("Synthetic PDF Resume"), "pdf")).resolves.toEqual({
      status: "EXTRACTED",
      text: "Synthetic PDF Resume",
      suggestions: {},
    });
  });

  it("extracts raw text from a small synthetic DOCX", async () => {
    await expect(extractResumeText(makeDocx("Synthetic DOCX Resume"), "docx")).resolves.toEqual({
      status: "EXTRACTED",
      text: "Synthetic DOCX Resume",
      suggestions: {},
    });
  });

  it("returns only literal section-based suggestions and preserves unparsed education and experience text", async () => {
    const extracted = await extractResumeText(makeDocx([
      "SUMMARY",
      "Builds reliable internal tools.",
      "SKILLS",
      "TypeScript, Node.js",
      "EDUCATION",
      "B.Eng, Synthetic University, 2020-2024",
      "EXPERIENCE",
      "Platform Engineer at Synthetic Labs",
    ].join("\n")), "docx");

    expect(extracted).toMatchObject({
      status: "EXTRACTED",
      suggestions: {
        summary: "Builds reliable internal tools.",
        skills: [{ name: "TypeScript" }, { name: "Node.js" }],
        education: [{ sourceText: "B.Eng, Synthetic University, 2020-2024" }],
        experience: [{ sourceText: "Platform Engineer at Synthetic Labs" }],
      },
    });
    if (extracted.status === "EXTRACTED") {
      expect(extracted.suggestions.education?.[0]).not.toHaveProperty("institution");
      expect(extracted.suggestions.experience?.[0]).not.toHaveProperty("organization");
    }
  });

  it("returns NO_USABLE_TEXT for a valid PDF with no text", async () => {
    await expect(extractResumeText(makePdf(""), "pdf")).resolves.toEqual({
      status: "NO_USABLE_TEXT",
      text: "",
      suggestions: {},
    });
  });

  it("normalizes control characters, unicode compatibility forms, and whitespace", () => {
    expect(normalizeResumeText("  Ｒｅｓｕｍｅ\r\n\tSkill\u0000\u200b  ")).toBe("Resume\nSkill");
    expect(normalizeResumeText(" \u0000\u200b ")).toBe("");
  });

  it.each(["pdf", "docx"] as const)("reports malformed %s documents without parser details", async (format) => {
    const content = Buffer.from("malformed synthetic document");
    await expect(extractResumeText(content, format)).rejects.toMatchObject({
      name: "ResumeParserError",
      code: "INVALID_DOCUMENT",
      message: expect.not.stringContaining("malformed synthetic document"),
    });
  });

  it("destroys the PDF parser after an extraction error", async () => {
    const getText = vi.spyOn(PDFParse.prototype, "getText").mockRejectedValue(new Error("private fixture text"));
    const destroy = vi.spyOn(PDFParse.prototype, "destroy").mockResolvedValue();

    await expect(extractResumeText(makePdf("Synthetic Error Fixture"), "pdf"))
      .rejects.toBeInstanceOf(ResumeParserError);

    expect(getText).toHaveBeenCalledOnce();
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("rejects an empty input buffer", async () => {
    await expect(extractResumeText(Buffer.alloc(0), "pdf")).rejects.toMatchObject({
      code: "INVALID_DOCUMENT",
    });
  });
});
