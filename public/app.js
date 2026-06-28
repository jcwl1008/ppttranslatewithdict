const form = document.querySelector("#translateForm");
const fileInput = document.querySelector("#pptxFile");
const fileName = document.querySelector("#fileName");
const dropZone = document.querySelector("#dropZone");
const statusCard = document.querySelector("#engineStatus");
const progress = document.querySelector("#progress");
const result = document.querySelector("#result");
const submitButton = document.querySelector("#submitButton");
const dictionaryForm = document.querySelector("#dictionaryForm");
const dictionaryList = document.querySelector("#dictionaryList");
const termSource = document.querySelector("#termSource");
const termTarget = document.querySelector("#termTarget");
const termMode = document.querySelector("#termMode");
const resetDictionary = document.querySelector("#resetDictionary");

const DICTIONARY_KEY = "pptxTranslatorDictionary";
const DEFAULT_DICTIONARY = [
  { source: "Galaxy AI", target: "Galaxy AI", mode: "preserve", locked: true },
  { source: "Circle to Search", target: "一圈即搜", mode: "replace", locked: true },
  { source: "Samsung Account", target: "Samsung Account", mode: "preserve", locked: true },
  { source: "One UI", target: "One UI", mode: "preserve", locked: true }
];

let dictionary = loadDictionary();

refreshHealth();
renderDictionary();

fileInput.addEventListener("change", () => {
  fileName.textContent = fileInput.files[0]?.name || "No file selected";
});

for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add("dragging");
  });
}

for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, () => dropZone.classList.remove("dragging"));
}

dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  const file = [...event.dataTransfer.files].find((item) => item.name.toLowerCase().endsWith(".pptx"));
  if (!file) {
    showResult("Please drop a `.pptx` PowerPoint file.", true);
    return;
  }
  fileInput.files = event.dataTransfer.files;
  fileName.textContent = file.name;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = fileInput.files[0];
  if (!file) {
    showResult("Choose a PowerPoint file first.", true);
    return;
  }

  progress.hidden = false;
  result.hidden = true;
  submitButton.disabled = true;

  try {
    const payload = new FormData(form);
    payload.set("dictionary", JSON.stringify(dictionary.map(({ source, target, mode }) => ({ source, target, mode }))));
    const response = await fetch("/api/translate", {
      method: "POST",
      body: payload
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: "Translation failed." }));
      throw new Error(error.detail || error.error || "Translation failed.");
    }

    const blob = await response.blob();
    const downloadName = getDownloadName(response, file.name);
    const url = URL.createObjectURL(blob);
    const translated = response.headers.get("X-Translated-Paragraphs") || "0";
    const scanned = response.headers.get("X-Scanned-Paragraphs") || "0";

    showResult(
      `Finished. Translated ${translated} of ${scanned} text paragraphs. <a href="${url}" download="${downloadName}">Download ${downloadName}</a>`,
      false
    );
  } catch (error) {
    showResult(error.message, true);
  } finally {
    progress.hidden = true;
    submitButton.disabled = false;
  }
});

dictionaryForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const source = termSource.value.trim();
  const mode = termMode.value === "preserve" ? "preserve" : "replace";
  const target = mode === "preserve" ? source : termTarget.value.trim();

  if (!source || !target) {
    showResult("Add both English wording and preferred output, or choose Keep original English.", true);
    return;
  }

  dictionary = [
    ...dictionary.filter((item) => item.source.toLowerCase() !== source.toLowerCase()),
    { source, target, mode }
  ];
  saveDictionary();
  renderDictionary();
  dictionaryForm.reset();
});

termMode.addEventListener("change", () => {
  const preserving = termMode.value === "preserve";
  termTarget.disabled = preserving;
  termTarget.placeholder = preserving ? "Same as English wording" : "一圈即搜";
});

resetDictionary.addEventListener("click", () => {
  dictionary = [...DEFAULT_DICTIONARY];
  saveDictionary();
  renderDictionary();
});

async function refreshHealth() {
  try {
    const response = await fetch("/api/health");
    const health = await response.json();
    statusCard.classList.toggle("ready", health.ready);
    statusCard.classList.toggle("error", !health.ready);
    statusCard.querySelector("strong").textContent = health.ready ? "Offline engine ready" : "Offline engine not ready";
    statusCard.querySelector("p").textContent = health.message;
  } catch {
    statusCard.classList.add("error");
    statusCard.querySelector("strong").textContent = "Offline engine not ready";
    statusCard.querySelector("p").textContent = "Cannot contact the local translation server.";
  }
}

function showResult(message, isError) {
  result.hidden = false;
  result.style.background = isError ? "#fff1f3" : "#f2f7ff";
  result.style.color = isError ? "#a7283f" : "#5e6a7d";
  result.innerHTML = message;
}

function getDownloadName(response, originalName) {
  const header = response.headers.get("Content-Disposition") || "";
  const encoded = header.match(/filename="([^"]+)"/)?.[1];
  if (encoded) return decodeURIComponent(encoded);
  return originalName.replace(/\.pptx$/i, "_traditional_chinese.pptx");
}

function loadDictionary() {
  try {
    const saved = JSON.parse(localStorage.getItem(DICTIONARY_KEY) || "[]");
    if (Array.isArray(saved) && saved.length) {
      return mergeDefaultDictionary(saved);
    }
  } catch {
    // Fall through to defaults if local storage contains invalid JSON.
  }
  return [...DEFAULT_DICTIONARY];
}

function saveDictionary() {
  localStorage.setItem(DICTIONARY_KEY, JSON.stringify(dictionary));
}

function mergeDefaultDictionary(saved) {
  const merged = [...DEFAULT_DICTIONARY];
  for (const item of saved) {
    const source = String(item.source || "").trim();
    const mode = item.mode === "preserve" ? "preserve" : "replace";
    const target = mode === "preserve" ? source : String(item.target || "").trim();
    if (!source || !target) continue;
    if (merged.some((entry) => entry.source.toLowerCase() === source.toLowerCase())) continue;
    merged.push({ source, target, mode });
  }
  return merged;
}

function renderDictionary() {
  dictionaryList.innerHTML = "";
  for (const item of dictionary) {
    const row = document.createElement("div");
    row.className = "dictionary-row";
    row.innerHTML = `
      <div><span>English</span><strong></strong></div>
      <div><span>${item.mode === "preserve" ? "Keep original" : "Preferred output"}</span><strong></strong></div>
      <button type="button"${item.locked ? " disabled" : ""}>${item.locked ? "Default" : "Remove"}</button>
    `;
    row.children[0].querySelector("strong").textContent = item.source;
    row.children[1].querySelector("strong").textContent = item.target;
    row.querySelector("button").addEventListener("click", () => {
      dictionary = dictionary.filter((entry) => entry.source !== item.source);
      saveDictionary();
      renderDictionary();
    });
    dictionaryList.append(row);
  }
}
