const DEFAULT_SETTINGS = {
  autoPopup: true,
  englishOnly: true,
  useAi: false,
  apiKey: "",
  apiBaseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  contextChars: 520,
  fallbackTranslate: true
};

const fields = {
  autoPopup: document.getElementById("autoPopup"),
  englishOnly: document.getElementById("englishOnly"),
  useAi: document.getElementById("useAi"),
  apiBaseUrl: document.getElementById("apiBaseUrl"),
  apiKey: document.getElementById("apiKey"),
  model: document.getElementById("model"),
  contextChars: document.getElementById("contextChars"),
  fallbackTranslate: document.getElementById("fallbackTranslate")
};

const saveButton = document.getElementById("saveButton");
const testButton = document.getElementById("testButton");
const statusNode = document.getElementById("status");

loadSettings();

saveButton.addEventListener("click", saveSettings);
testButton.addEventListener("click", testTranslation);

function loadSettings() {
  chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
    const settings = { ...DEFAULT_SETTINGS, ...items };
    fields.autoPopup.checked = settings.autoPopup;
    fields.englishOnly.checked = settings.englishOnly;
    fields.useAi.checked = settings.useAi;
    fields.apiBaseUrl.value = settings.apiBaseUrl || DEFAULT_SETTINGS.apiBaseUrl;
    fields.apiKey.value = settings.apiKey || "";
    fields.model.value = settings.model || DEFAULT_SETTINGS.model;
    fields.contextChars.value = settings.contextChars;
    fields.fallbackTranslate.checked = settings.fallbackTranslate;
  });
}

function readSettings() {
  return {
    autoPopup: fields.autoPopup.checked,
    englishOnly: fields.englishOnly.checked,
    useAi: fields.useAi.checked,
    apiBaseUrl: normalizeApiBaseUrl(fields.apiBaseUrl.value),
    apiKey: fields.apiKey.value.trim(),
    model: fields.model.value.trim() || DEFAULT_SETTINGS.model,
    contextChars: clamp(Number(fields.contextChars.value) || DEFAULT_SETTINGS.contextChars, 80, 1000),
    fallbackTranslate: fields.fallbackTranslate.checked
  };
}

async function saveSettings() {
  const settings = readSettings();

  if (settings.useAi && !settings.apiKey) {
    setStatus("请先填写 AI API Key");
    return false;
  }

  if (settings.useAi) {
    const granted = await ensureApiHostPermission(settings.apiBaseUrl);
    if (!granted) {
      setStatus("未获得 AI 接口域名权限，设置未保存");
      return false;
    }
  }

  await setStorage(settings);
  setStatus("已保存");

  return true;
}

async function testTranslation() {
  const saved = await saveSettings();
  if (!saved) {
    return;
  }

  setStatus("正在测试...");

  chrome.runtime.sendMessage(
    {
      type: "translate-selection",
      payload: {
        selectedText: "charge",
        selectedKind: "word",
        sentence: "The hotel will charge a small fee for late checkout.",
        paragraph: "The hotel will charge a small fee for late checkout, but guests can store luggage for free.",
        pageTitle: "Test"
      }
    },
    (response) => {
      if (chrome.runtime.lastError) {
        setStatus(`测试失败：${chrome.runtime.lastError.message}`);
        return;
      }

      if (!response || !response.ok) {
        setStatus(`测试失败：${(response && response.error) || "未知错误"}`);
        return;
      }

      const result = response.result;
      setStatus(`测试成功：charge = ${result.translation}`);
    }
  );
}

function setStatus(text) {
  statusNode.textContent = text;
  window.clearTimeout(setStatus.timer);
  setStatus.timer = window.setTimeout(() => {
    statusNode.textContent = "";
  }, 3200);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeApiBaseUrl(value) {
  const raw = (value || DEFAULT_SETTINGS.apiBaseUrl).trim();

  try {
    const url = new URL(raw);
    url.pathname = url.pathname.replace(/\/+$/, "") || "/v1";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
  } catch (_error) {
    return DEFAULT_SETTINGS.apiBaseUrl;
  }
}

function ensureApiHostPermission(apiBaseUrl) {
  const origin = new URL(apiBaseUrl).origin;

  if (origin === "https://api.openai.com") {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    chrome.permissions.request({ origins: [`${origin}/*`] }, resolve);
  });
}

function setStorage(settings) {
  return new Promise((resolve) => {
    chrome.storage.sync.set(settings, resolve);
  });
}
