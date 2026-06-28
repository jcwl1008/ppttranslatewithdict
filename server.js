import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { join, basename, extname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT || 8787);
const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;
const TRANSLATOR_SCRIPT = fileURLToPath(new URL("./translator.py", import.meta.url));
const PYTHON_BIN = process.env.PYTHON_BIN || "python3";

const PUBLIC_DIR = new URL("./public/", import.meta.url);

createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/api/health") {
      return json(res, 200, await getHealth());
    }

    if (req.method === "POST" && url.pathname === "/api/translate") {
      return await handleTranslate(req, res);
    }

    if (req.method === "GET") {
      return await serveStatic(url.pathname, res);
    }

    return json(res, 405, { error: "Method not allowed" });
  } catch (error) {
    console.error(error);
    return json(res, 500, { error: error.message || "Unexpected server error" });
  }
}).listen(PORT, () => {
  console.log(`PowerPoint translator running at http://localhost:${PORT}`);
});

async function handleTranslate(req, res) {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.includes("multipart/form-data")) {
    return json(res, 400, { error: "Upload a .pptx file with multipart/form-data." });
  }

  const body = await readRequestBody(req);
  const parts = parseMultipart(body, contentType);
  const file = parts.find((part) => part.filename);
  const dictionary = parseDictionary(parts.find((part) => part.name === "dictionary")?.data);

  if (!file) return json(res, 400, { error: "No PowerPoint file was uploaded." });
  if (extname(file.filename).toLowerCase() !== ".pptx") {
    return json(res, 400, { error: "Please upload a .pptx PowerPoint file." });
  }

  const health = await getHealth();
  if (!health.ready) {
    return json(res, 503, {
      error: "No ready offline translation engine was found.",
      detail: health.message
    });
  }

  const workDir = await mkdtemp(join(tmpdir(), "pptx-translator-"));
  try {
    const inputPath = join(workDir, safeName(file.filename));
    const extractDir = join(workDir, "pptx");
    const outputName = translatedFileName(file.filename);
    const outputPath = join(workDir, outputName);

    await writeFile(inputPath, file.data);
    await mkdir(extractDir, { recursive: true });
    await run("unzip", ["-q", inputPath, "-d", extractDir]);

    const targets = await findXmlTargets(extractDir);
    const plan = await collectTextPlan(targets);
    const translations = await translateTexts(plan.uniqueTexts, dictionary);
    const stats = await applyTranslations(plan, translations);

    await zipDirectory(extractDir, outputPath);
    const output = await readFile(outputPath);

    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "Content-Disposition": `attachment; filename="${encodeURIComponent(outputName)}"`,
      "X-Translated-Paragraphs": String(stats.translated),
      "X-Scanned-Paragraphs": String(stats.scanned),
      "X-Engine": "Argos Translate en-zt"
    });
    res.end(output);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function collectTextPlan(targets) {
  const uniqueTexts = [];
  const seen = new Set();
  const files = [];

  for (const filePath of targets) {
    const xml = await readFile(filePath, "utf8");
    const replacements = [];
    const paragraphRegex = /<a:p\b[\s\S]*?<\/a:p>/g;
    let match;

    while ((match = paragraphRegex.exec(xml))) {
      const paragraph = match[0];
      const textNodes = [...paragraph.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)];
      if (!textNodes.length) continue;

      const source = textNodes.map((node) => decodeXml(node[1])).join("");
      if (!shouldTranslate(source)) continue;

      if (!seen.has(source)) {
        seen.add(source);
        uniqueTexts.push(source);
      }

      replacements.push({ start: match.index, end: match.index + paragraph.length, paragraph, source });
    }

    if (replacements.length) {
      files.push({ filePath, xml, replacements });
    }
  }

  return { files, uniqueTexts };
}

async function applyTranslations(plan, translations) {
  let scanned = 0;
  let translated = 0;

  for (const file of plan.files) {
    let cursor = 0;
    let nextXml = "";

    for (const item of file.replacements) {
      scanned += 1;
      const translatedText = translations.get(item.source);
      nextXml += file.xml.slice(cursor, item.start);

      if (translatedText && translatedText !== item.source) {
        translated += 1;
        nextXml += replaceParagraphText(item.paragraph, translatedText);
      } else {
        nextXml += item.paragraph;
      }

      cursor = item.end;
    }

    nextXml += file.xml.slice(cursor);
    await writeFile(file.filePath, nextXml, "utf8");
  }

  return { scanned, translated };
}

function replaceParagraphText(paragraph, translatedText) {
  let usedFirstTextNode = false;
  return paragraph.replace(/(<a:t\b[^>]*>)([\s\S]*?)(<\/a:t>)/g, (full, open, text, close) => {
    if (!usedFirstTextNode) {
      usedFirstTextNode = true;
      return `${open}${encodeXml(translatedText)}${close}`;
    }
    return `${open}${close}`;
  });
}

async function translateTexts(texts, dictionary) {
  const translations = new Map();
  const chunks = chunk(texts, 80);

  for (const list of chunks) {
    const translated = await translateBatch(list, dictionary);
    list.forEach((source, index) => translations.set(source, translated[index] || source));
  }

  return translations;
}

async function translateBatch(texts, dictionary) {
  if (!texts.length) return [];

  const output = await runCapture(PYTHON_BIN, [TRANSLATOR_SCRIPT], JSON.stringify({ texts, dictionary }));
  const parsed = JSON.parse(output);
  if (!Array.isArray(parsed) || parsed.length !== texts.length) {
    throw new Error("Argos Translate did not return the expected translation array.");
  }

  return parsed.map((item, index) => cleanTranslation(String(item || texts[index])));
}

function parseDictionary(data) {
  if (!data) return [];
  try {
    const parsed = JSON.parse(data.toString("utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ({
        source: String(item.source || "").trim(),
        target: String(item.target || "").trim(),
        mode: item.mode === "preserve" ? "preserve" : "replace"
      }))
      .filter((item) => item.source && (item.mode === "preserve" || item.target))
      .slice(0, 500);
  } catch {
    return [];
  }
}

async function getHealth() {
  try {
    const output = await runCapture(PYTHON_BIN, [TRANSLATOR_SCRIPT, "--health"]);
    const data = JSON.parse(output);
    return {
      ready: Boolean(data.ready),
      engine: "argos-translate",
      installedLanguages: data.installedLanguages || [],
      message: data.ready
        ? "Argos Translate English to Traditional Chinese is ready."
        : data.message || "Argos Translate is installed, but the English to Traditional Chinese model is missing."
    };
  } catch (error) {
    return {
      ready: false,
      engine: "argos-translate",
      installedLanguages: [],
      message: "Cannot run Argos Translate. Install dependencies with: python3 -m pip install --user argostranslate opencc"
    };
  }
}

async function findXmlTargets(root) {
  const allFiles = await walk(root);
  return allFiles.filter((file) => {
    const rel = file.slice(root.length + 1).replaceAll("\\", "/");
    return /^ppt\/(slides|notesSlides|slideLayouts|slideMasters|charts|diagrams)\/.+\.xml$/.test(rel);
  });
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    if (entry.isFile()) files.push(path);
  }
  return files;
}

async function zipDirectory(sourceDir, outputPath) {
  await run("zip", ["-qr", outputPath, "."], { cwd: sourceDir });
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => stderr += chunk);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed with code ${code}: ${stderr}`));
    });
  });
}

function runCapture(command, args, stdin = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => stdout += chunk);
    child.stderr.on("data", (chunk) => stderr += chunk);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`${command} failed with code ${code}: ${stderr}`));
    });
    child.stdin.end(stdin);
  });
}

async function readRequestBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_UPLOAD_BYTES) throw new Error("Uploaded file is too large. Limit: 80 MB.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseMultipart(body, contentType) {
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!boundaryMatch) throw new Error("Missing multipart boundary.");
  const boundary = Buffer.from(`--${boundaryMatch[1] || boundaryMatch[2]}`);
  const parts = [];
  let start = body.indexOf(boundary);

  while (start !== -1) {
    start += boundary.length;
    if (body[start] === 45 && body[start + 1] === 45) break;
    if (body[start] === 13 && body[start + 1] === 10) start += 2;

    const next = body.indexOf(boundary, start);
    if (next === -1) break;

    const part = body.slice(start, next - 2);
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd !== -1) {
      const headers = part.slice(0, headerEnd).toString("utf8");
      const data = part.slice(headerEnd + 4);
      const disposition = headers.match(/content-disposition:[^\r\n]+/i)?.[0] || "";
      const name = disposition.match(/name="([^"]+)"/)?.[1] || "";
      const filename = disposition.match(/filename="([^"]*)"/)?.[1];
      parts.push({ name, filename, data });
    }

    start = next;
  }

  return parts;
}

async function serveStatic(pathname, res) {
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const safePath = requested.split("/").filter((part) => part && part !== "..").join("/");
  const fileUrl = new URL(safePath, PUBLIC_DIR);

  try {
    const fileStat = await stat(fileUrl);
    if (!fileStat.isFile()) throw new Error("Not found");
    const file = await readFile(fileUrl);
    const type = contentTypeFor(basename(safePath));
    res.writeHead(200, { "Content-Type": type });
    res.end(file);
  } catch {
    json(res, 404, { error: "Not found" });
  }
}

function json(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

function contentTypeFor(file) {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

function decodeXml(value) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function encodeXml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function shouldTranslate(value) {
  const text = value.trim();
  if (!text) return false;
  if (!/[A-Za-z]/.test(text)) return false;
  if (/^[\d\s.,:%()+\-–—/\\|]+$/.test(text)) return false;
  return true;
}

function cleanTranslation(value) {
  return value
    .replace(/^["'\s]+|["'\s]+$/g, "")
    .replace(/\s+\n/g, "\n")
    .replace(/\n\s+/g, "\n");
}

function chunk(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function safeName(file) {
  return basename(file).replace(/[^\w .()[\]-]+/g, "_");
}

function translatedFileName(file) {
  const ext = extname(file);
  const name = basename(file, ext);
  return `${name}_traditional_chinese${ext}`;
}
