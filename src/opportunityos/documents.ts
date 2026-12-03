import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve, sep } from "node:path";
import { ensureHome, paths } from "../paths.js";
import { saveProfile, saveResume } from "../profile.js";
import { parseResumeText, extractText, validateDocxBuffer } from "../resume-import.js";
import {
  deleteDocumentRecord, getDocumentRecord, insertDocumentRecord, listDocumentRecords,
  setPrimaryDocumentRecord, type DocumentRecord,
} from "./store.js";

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
const CATEGORY = new Set<DocumentRecord["category"]>(["cv", "certificate", "transcript", "other"]);

export class DocumentValidationError extends Error {}

function documentPath(doc: DocumentRecord): string {
  const root = resolve(paths.documents);
  const file = resolve(root, `${doc.id}${doc.extension}`);
  if (!file.startsWith(`${root}${sep}`)) throw new Error("Invalid document path.");
  return file;
}

export async function uploadDocument(name: string, category: string, bytes: Buffer): Promise<DocumentRecord> {
  const safeName = basename(name).replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const extension = extname(safeName).toLowerCase();
  if (!safeName || safeName.length > 240) throw new DocumentValidationError("Document name must be between 1 and 240 characters.");
  if (!CATEGORY.has(category as DocumentRecord["category"])) throw new DocumentValidationError("Unsupported document category.");
  if (extension !== ".pdf" && extension !== ".docx") throw new DocumentValidationError("Only PDF and DOCX documents are supported.");
  if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES) throw new DocumentValidationError(`Document size must be between 1 byte and ${MAX_DOCUMENT_BYTES} bytes.`);
  const signatureOk = extension === ".pdf"
    ? bytes.subarray(0, 5).toString("ascii") === "%PDF-"
    : bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!signatureOk) throw new DocumentValidationError(`The uploaded content does not match ${extension}.`);
  if (extension === ".docx") {
    try { validateDocxBuffer(bytes); }
    catch { throw new DocumentValidationError("The uploaded DOCX is not a readable Word document."); }
  }
  const doc: DocumentRecord = {
    id: randomUUID(), name: safeName, category: category as DocumentRecord["category"],
    extension: extension as DocumentRecord["extension"], size: bytes.length,
    createdAt: new Date().toISOString(), isPrimary: false,
  };
  await mkdir(paths.documents, { recursive: true, mode: 0o700 });
  const target = documentPath(doc);
  await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
  try {
    insertDocumentRecord(doc);
  } catch (error) {
    await unlink(target);
    throw error;
  }
  return doc;
}

export function getDocuments(): DocumentRecord[] {
  return listDocumentRecords();
}

export async function readDocument(id: string): Promise<{ document: DocumentRecord; bytes: Buffer } | undefined> {
  const document = getDocumentRecord(id);
  if (!document) return undefined;
  return { document, bytes: await readFile(documentPath(document)) };
}

export function setPrimaryCv(id: string): DocumentRecord {
  const document = getDocumentRecord(id);
  if (!document || document.category !== "cv") throw new DocumentValidationError("Choose an existing CV document.");
  saveProfile({ resumePdf: documentPath(document) });
  if (!setPrimaryDocumentRecord(id)) throw new DocumentValidationError("Choose an existing CV document.");
  return getDocumentRecord(id)!;
}

export async function importDocumentAsResume(id: string) {
  const document = getDocumentRecord(id);
  if (!document || document.category !== "cv") throw new DocumentValidationError("Choose an existing CV document.");
  const path = documentPath(document);
  const text = await extractText(path);
  const resume = parseResumeText(text);
  ensureHome();
  await writeFile(paths.resumeSource, text, "utf8");
  saveResume(resume);
  return resume;
}

export async function removeDocument(id: string): Promise<boolean> {
  const document = getDocumentRecord(id);
  if (!document) return false;
  if (document.isPrimary) saveProfile({ resumePdf: "" });
  await unlink(documentPath(document));
  return deleteDocumentRecord(id);
}
