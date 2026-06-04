const DEFAULT_SETTINGS = {
  autoPopup: true,
  englishOnly: true,
  contextChars: 520
};

const HOST_ID = "context-word-translator-root";
const MAX_SELECTION_LENGTH = 360;
const MAX_SELECTION_WORDS = 60;
const FLOAT_WIDTH = 340;

let activeHost = null;
let activeShadow = null;
let activeRequestId = 0;
let activePayload = null;

document.addEventListener("mouseup", () => {
  window.setTimeout(handleSelectionChange, 80);
});

document.addEventListener("keyup", (event) => {
  if (event.key === "Shift" || event.key === "Meta" || event.key === "Control") {
    window.setTimeout(handleSelectionChange, 80);
  }
});

document.addEventListener(
  "mousedown",
  (event) => {
    if (!activeHost) {
      return;
    }

    if (event.composedPath && event.composedPath().includes(activeHost)) {
      return;
    }

    hidePopup();
  },
  true
);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    hidePopup();
  }
});

async function handleSelectionChange() {
  const settings = await getSettings();
  if (!settings.autoPopup) {
    return;
  }

  const selectionInfo = getSelectionInfo(settings);
  if (!selectionInfo) {
    return;
  }

  activePayload = selectionInfo.payload;
  activeRequestId += 1;
  const requestId = activeRequestId;

  showPopup(selectionInfo.rect, renderLoading(selectionInfo.payload.selectedText));

  chrome.runtime.sendMessage(
    {
      type: "translate-selection",
      payload: selectionInfo.payload
    },
    (response) => {
      if (requestId !== activeRequestId) {
        return;
      }

      if (chrome.runtime.lastError) {
        updatePopup(renderError(chrome.runtime.lastError.message));
        return;
      }

      if (!response || !response.ok) {
        updatePopup(renderError((response && response.error) || "翻译失败"));
        return;
      }

      updatePopup(renderResult(response.result));
    }
  );
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
      resolve({ ...DEFAULT_SETTINGS, ...items });
    });
  });
}

function getSelectionInfo(settings) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }

  const range = selection.getRangeAt(0);
  if (!range || isInsideEditable(range.commonAncestorContainer)) {
    return null;
  }

  const selectedText = normalizeSpaces(selection.toString());
  if (!isAllowedSelection(selectedText, settings)) {
    return null;
  }

  const rect = getRangeRect(range);
  if (!rect) {
    return null;
  }

  const context = buildContext(range, selectedText, settings.contextChars);

  return {
    rect,
    payload: {
      selectedText,
      selectedKind: inferSelectionKind(selectedText),
      sentence: context.sentence,
      paragraph: context.paragraph,
      pageTitle: document.title || "",
      pageLang: document.documentElement.lang || "",
      pageUrl: location.href
    }
  };
}

function isAllowedSelection(text, settings) {
  if (!text || text.length > MAX_SELECTION_LENGTH) {
    return false;
  }

  if (/[\n\r\t]/.test(text)) {
    return false;
  }

  if (settings.englishOnly && !/[A-Za-z]/.test(text)) {
    return false;
  }

  if (settings.englishOnly && /[\u3400-\u9fff]/.test(text)) {
    return false;
  }

  const wordLikeCount = (text.match(/[A-Za-z][A-Za-z'-]*/g) || []).length;
  return wordLikeCount > 0 && wordLikeCount <= MAX_SELECTION_WORDS;
}

function isInsideEditable(node) {
  const element = node && node.nodeType === Node.ELEMENT_NODE ? node : node && node.parentElement;
  if (!element) {
    return false;
  }

  return Boolean(
    element.closest(
      "input, textarea, select, [contenteditable='true'], [contenteditable=''], [role='textbox']"
    )
  );
}

function getRangeRect(range) {
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width || rect.height);
  const rect = rects[0] || range.getBoundingClientRect();

  if (!rect || (!rect.width && !rect.height)) {
    return null;
  }

  return rect;
}

function buildContext(range, selectedText, contextChars) {
  const block = getContextBlock(range.commonAncestorContainer);
  const rawText = block ? block.innerText || block.textContent || "" : document.body.innerText || "";
  const paragraph = createContextWindow(rawText, selectedText, contextChars || DEFAULT_SETTINGS.contextChars);
  const sentence = findSentence(paragraph, selectedText);

  return {
    paragraph,
    sentence: sentence || paragraph
  };
}

function getContextBlock(node) {
  let element = node && node.nodeType === Node.ELEMENT_NODE ? node : node && node.parentElement;
  const blockTags = new Set([
    "P",
    "LI",
    "ARTICLE",
    "SECTION",
    "MAIN",
    "BLOCKQUOTE",
    "TD",
    "TH",
    "DIV"
  ]);

  while (element && element !== document.body) {
    const text = normalizeSpaces(element.innerText || element.textContent || "");
    if (blockTags.has(element.tagName) && text.length >= 20) {
      return element;
    }
    element = element.parentElement;
  }

  return document.body;
}

function createContextWindow(rawText, selectedText, limit) {
  const text = normalizeSpaces(rawText);
  if (!text) {
    return "";
  }

  const lowerText = text.toLowerCase();
  const lowerSelection = selectedText.toLowerCase();
  const index = lowerText.indexOf(lowerSelection);

  if (index < 0) {
    return text.slice(0, limit * 2);
  }

  const start = Math.max(0, index - limit);
  const end = Math.min(text.length, index + selectedText.length + limit);
  return text.slice(start, end);
}

function findSentence(text, selectedText) {
  const index = text.toLowerCase().indexOf(selectedText.toLowerCase());
  if (index < 0) {
    return "";
  }

  const before = text.slice(0, index);
  const after = text.slice(index + selectedText.length);
  const sentenceStart = Math.max(
    before.lastIndexOf("."),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("。"),
    before.lastIndexOf("！"),
    before.lastIndexOf("？")
  );

  const afterMatch = after.search(/[.!?。！？]/);
  const start = sentenceStart >= 0 ? sentenceStart + 1 : 0;
  const end = afterMatch >= 0 ? index + selectedText.length + afterMatch + 1 : text.length;

  return normalizeSpaces(text.slice(start, end));
}

function showPopup(rect, html) {
  ensurePopup();
  positionPopup(rect);
  updatePopup(html);
}

function ensurePopup() {
  if (activeHost && activeShadow) {
    return;
  }

  activeHost = document.getElementById(HOST_ID);
  if (!activeHost) {
    activeHost = document.createElement("div");
    activeHost.id = HOST_ID;
    document.documentElement.appendChild(activeHost);
  }

  activeShadow = activeHost.shadowRoot || activeHost.attachShadow({ mode: "open" });
}

function positionPopup(rect) {
  const left = clamp(rect.left + rect.width / 2 - FLOAT_WIDTH / 2, 8, window.innerWidth - FLOAT_WIDTH - 8);
  const belowTop = rect.bottom + 10;
  const top = belowTop < window.innerHeight - 260 ? belowTop : Math.max(8, rect.top - 260);

  activeHost.style.position = "fixed";
  activeHost.style.left = `${Math.round(left)}px`;
  activeHost.style.top = `${Math.round(top)}px`;
  activeHost.style.width = `${FLOAT_WIDTH}px`;
  activeHost.style.zIndex = "2147483647";
}

function updatePopup(html) {
  if (!activeShadow) {
    return;
  }

  activeShadow.innerHTML = `${getPopupStyles()}<div class="panel">${html}</div>`;
  const speakButton = activeShadow.querySelector("[data-action='speak']");
  const closeButton = activeShadow.querySelector("[data-action='close']");

  if (speakButton) {
    speakButton.addEventListener("click", () => {
      speakAmericanEnglish((activePayload && activePayload.selectedText) || "");
    });
  }

  if (closeButton) {
    closeButton.addEventListener("click", hidePopup);
  }
}

function hidePopup() {
  activeRequestId += 1;
  activePayload = null;

  if (activeHost) {
    activeHost.remove();
  }

  activeHost = null;
  activeShadow = null;
}

function renderLoading(text) {
  return `
    <div class="header">
      <div>
        <div class="eyebrow">正在翻译</div>
        <div class="word">${escapeHtml(text)}</div>
      </div>
      <button class="iconButton" data-action="close" aria-label="关闭">x</button>
    </div>
    <div class="skeleton wide"></div>
    <div class="skeleton"></div>
  `;
}

function renderResult(result) {
  const alternatives = result.alternatives && result.alternatives.length
    ? `<div class="alternatives">${result.alternatives.map((item) => `<span>${escapeHtml(item)}</span>`).join("")}</div>`
    : "";
  const ipa = result.ipa ? `<span>${escapeHtml(result.ipa)}</span>` : "";
  const partOfSpeech = result.partOfSpeech ? `<span>${escapeHtml(result.partOfSpeech)}</span>` : "";
  const selectedKind = result.selectedKind ? `<span>${escapeHtml(getKindLabel(result.selectedKind))}</span>` : "";
  const confidence = result.confidence ? `<span>${escapeHtml(getConfidenceLabel(result.confidence))}</span>` : "";
  const note = result.note ? `<div class="note">${escapeHtml(result.note)}</div>` : "";

  return `
    <div class="header">
      <div>
        <div class="eyebrow">${escapeHtml(result.source || "翻译")}</div>
        <div class="word">${escapeHtml(result.selectedText || "")}</div>
      </div>
      <div class="actions">
        <button class="soundButton" data-action="speak" title="美式英语读音" aria-label="美式英语读音">US</button>
        <button class="iconButton" data-action="close" aria-label="关闭">x</button>
      </div>
    </div>
    <div class="translation">${escapeHtml(result.translation || "")}</div>
    <div class="meta">${selectedKind}${partOfSpeech}${ipa}${confidence}</div>
    ${result.explanation ? `<div class="explanation">${escapeHtml(result.explanation)}</div>` : ""}
    ${alternatives}
    ${note}
  `;
}

function renderError(message) {
  return `
    <div class="header">
      <div>
        <div class="eyebrow">翻译失败</div>
        <div class="word">请稍后重试</div>
      </div>
      <button class="iconButton" data-action="close" aria-label="关闭">x</button>
    </div>
    <div class="error">${escapeHtml(message || "未知错误")}</div>
  `;
}

function speakAmericanEnglish(text) {
  const spokenText = normalizeSpaces(text);
  if (!spokenText || !window.speechSynthesis) {
    return;
  }

  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(spokenText);
  utterance.lang = "en-US";
  utterance.rate = 0.9;
  utterance.pitch = 1;

  const voices = window.speechSynthesis.getVoices();
  const preferredVoice =
    voices.find((voice) => voice.lang === "en-US" && /Google US English|Samantha|Alex|Microsoft/i.test(voice.name)) ||
    voices.find((voice) => voice.lang === "en-US") ||
    voices.find((voice) => /^en/i.test(voice.lang));

  if (preferredVoice) {
    utterance.voice = preferredVoice;
  }

  window.speechSynthesis.speak(utterance);
}

function getPopupStyles() {
  return `
    <style>
      :host {
        all: initial;
        color-scheme: light;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }

      * {
        box-sizing: border-box;
      }

      .panel {
        width: ${FLOAT_WIDTH}px;
        border: 1px solid rgba(24, 38, 57, 0.14);
        border-radius: 8px;
        background: #ffffff;
        color: #172033;
        box-shadow: 0 18px 52px rgba(18, 29, 43, 0.22);
        padding: 14px;
        line-height: 1.45;
      }

      .header {
        align-items: flex-start;
        display: flex;
        gap: 12px;
        justify-content: space-between;
      }

      .eyebrow {
        color: #607086;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0;
        line-height: 1.2;
        margin-bottom: 4px;
      }

      .word {
        color: #101827;
        font-size: 18px;
        font-weight: 750;
        line-height: 1.2;
        overflow-wrap: anywhere;
      }

      .actions {
        align-items: center;
        display: flex;
        gap: 6px;
      }

      button {
        border: 0;
        cursor: pointer;
        font: inherit;
      }

      .soundButton,
      .iconButton {
        align-items: center;
        background: #eef3f8;
        border-radius: 6px;
        color: #26364a;
        display: inline-flex;
        font-size: 12px;
        font-weight: 800;
        height: 30px;
        justify-content: center;
        min-width: 30px;
        padding: 0 8px;
      }

      .soundButton:hover,
      .iconButton:hover {
        background: #dfe8f1;
      }

      .translation {
        color: #0f6f5f;
        font-size: 24px;
        font-weight: 800;
        line-height: 1.25;
        margin-top: 12px;
        overflow-wrap: anywhere;
      }

      .meta {
        color: #506075;
        display: flex;
        flex-wrap: wrap;
        font-size: 12px;
        gap: 6px;
        margin-top: 8px;
        min-height: 2px;
      }

      .meta span,
      .alternatives span {
        background: #f4f7fa;
        border-radius: 6px;
        padding: 3px 7px;
      }

      .explanation,
      .error,
      .note {
        color: #334155;
        font-size: 13px;
        margin-top: 10px;
      }

      .error {
        color: #b42318;
      }

      .note {
        color: #8a5a00;
      }

      .alternatives {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }

      .alternatives span {
        color: #44546a;
        font-size: 12px;
      }

      .skeleton {
        animation: pulse 1.2s ease-in-out infinite;
        background: #edf2f7;
        border-radius: 6px;
        height: 14px;
        margin-top: 12px;
        width: 68%;
      }

      .skeleton.wide {
        height: 22px;
        width: 88%;
      }

      @keyframes pulse {
        0%,
        100% {
          opacity: 0.55;
        }

        50% {
          opacity: 1;
        }
      }
    </style>
  `;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function inferSelectionKind(text) {
  const normalized = normalizeSpaces(text);
  const words = normalized.match(/[A-Za-z][A-Za-z'-]*/g) || [];

  if (/[.!?。！？]$/.test(normalized) || words.length > 10) {
    return "sentence";
  }

  return words.length > 1 ? "phrase" : "word";
}

function getKindLabel(kind) {
  const labels = {
    word: "单词",
    phrase: "短语",
    sentence: "句子"
  };

  return labels[kind] || kind;
}

function getConfidenceLabel(confidence) {
  const labels = {
    high: "推理可信度高",
    medium: "推理可信度中",
    low: "推理可信度低"
  };

  return labels[confidence] || confidence;
}

function normalizeSpaces(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
