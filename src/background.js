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

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
    chrome.storage.sync.set({ ...DEFAULT_SETTINGS, ...items });
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "translate-selection") {
    return false;
  }

  translateSelection(message.payload)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((error) => {
      sendResponse({
        ok: false,
        error: error && error.message ? error.message : "翻译失败"
      });
    });

  return true;
});

async function translateSelection(payload) {
  const settings = await getSettings();
  const selectedText = normalizeSpaces(payload && payload.selectedText);

  if (!selectedText) {
    throw new Error("没有检测到可翻译的文本");
  }

  if (settings.useAi && settings.apiKey) {
    try {
      return await translateWithAi(payload, settings);
    } catch (error) {
      if (!settings.fallbackTranslate) {
        throw error;
      }

      const fallback = await translateWithFallback(payload, settings);
      return {
        ...fallback,
        note: `AI 翻译暂不可用，已使用兜底翻译。${error.message || ""}`.trim()
      };
    }
  }

  return translateWithFallback(payload, settings);
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
      resolve({ ...DEFAULT_SETTINGS, ...items });
    });
  });
}

async function translateWithAi(payload, settings) {
  const promptPayload = {
    selectedText: normalizeSpaces(payload.selectedText),
    selectedKind: normalizeSpaces(payload.selectedKind) || inferSelectionKind(payload.selectedText),
    sentence: normalizeSpaces(payload.sentence),
    paragraph: normalizeSpaces(payload.paragraph),
    pageTitle: normalizeSpaces(payload.pageTitle),
    pageLang: normalizeSpaces(payload.pageLang),
    pageUrl: normalizeSpaces(payload.pageUrl)
  };
  const endpoint = buildChatCompletionsUrl(settings.apiBaseUrl);

  const requestBody = {
    model: settings.model || DEFAULT_SETTINGS.model,
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          [
            "You are a context-aware English-to-Chinese reading assistant.",
            "Infer the meaning of the selected English word, phrase, or sentence from the surrounding context.",
            "If the selection is a word or phrase, choose the sense that best fits the sentence, not the most common dictionary meaning.",
            "If the selection is a full sentence, translate the intended meaning naturally into Chinese.",
            "Return only compact JSON. Do not include Markdown."
          ].join(" ")
      },
      {
        role: "user",
        content:
          "Return JSON with this exact shape: {\"selectedKind\":\"word|phrase|sentence\",\"translation\":\"最符合上下文的中文意思或自然译文\",\"partOfSpeech\":\"词性、短语类型或句子功能，可留空\",\"ipa\":\"美式 IPA；只有单词/短语需要，可留空\",\"explanation\":\"用中文说明你如何根据上下文推理出这个意思\",\"alternatives\":[\"其他可能含义，最多3个\"],\"confidence\":\"high|medium|low\"}. Input: " +
          JSON.stringify(promptPayload)
      }
    ]
  };

  let response = await fetchAi(endpoint, settings.apiKey, requestBody);

  if (!response.ok) {
    const text = await response.text();
    if (shouldRetryWithoutResponseFormat(response.status, text)) {
      const retryBody = { ...requestBody };
      delete retryBody.response_format;
      response = await fetchAi(endpoint, settings.apiKey, retryBody);
      if (!response.ok) {
        const retryText = await response.text();
        throw new Error(`AI 接口错误 ${response.status}: ${retryText.slice(0, 180)}`);
      }
    } else {
      throw new Error(`AI 接口错误 ${response.status}: ${text.slice(0, 180)}`);
    }
  }

  const data = await response.json();
  const content = data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content
    : "";
  const parsed = parseJsonObject(content);

  return normalizeTranslation({
    ...parsed,
    source: "AI 上下文推理",
    selectedText: promptPayload.selectedText
  });
}

function fetchAi(endpoint, apiKey, body) {
  return fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

function shouldRetryWithoutResponseFormat(status, errorText) {
  return status >= 400 && status < 500 && /response_format|json_object/i.test(errorText || "");
}

function buildChatCompletionsUrl(apiBaseUrl) {
  const base = normalizeSpaces(apiBaseUrl) || DEFAULT_SETTINGS.apiBaseUrl;
  const trimmed = base.replace(/\/+$/, "");

  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }

  return `${trimmed}/chat/completions`;
}

async function translateWithFallback(payload, settings) {
  const selectedText = normalizeSpaces(payload.selectedText);
  const context = `${payload.sentence || ""} ${payload.paragraph || ""}`;
  const dictionaryMatch = getContextualDictionaryMatch(selectedText, context);

  if (dictionaryMatch) {
    return normalizeTranslation({
      ...dictionaryMatch,
      source: "本地上下文词典",
      selectedText
    });
  }

  if (!settings.fallbackTranslate) {
    return normalizeTranslation({
      translation: "暂未找到释义",
      partOfSpeech: "",
      ipa: "",
      explanation: "已关闭公开翻译接口。可在设置中开启兜底翻译，或启用 AI 上下文翻译。",
      alternatives: [],
      source: "离线兜底",
      selectedText
    });
  }

  try {
    const url = new URL("https://api.mymemory.translated.net/get");
    url.searchParams.set("q", selectedText);
    url.searchParams.set("langpair", "en|zh-CN");

    const response = await fetch(url.toString());
    if (!response.ok) {
      throw new Error(`公开翻译接口错误 ${response.status}`);
    }

    const data = await response.json();
    const translatedText =
      data && data.responseData && data.responseData.translatedText
        ? data.responseData.translatedText
        : "";

    if (translatedText) {
      return normalizeTranslation({
        translation: translatedText,
        partOfSpeech: "",
        ipa: "",
        explanation: "未配置 AI 翻译时，使用公开翻译接口返回基础释义。",
        alternatives: [],
        source: "公开翻译接口",
        selectedText
      });
    }
  } catch (_error) {
    // Fall through to the offline response below.
  }

  return normalizeTranslation({
    translation: "暂未找到释义",
    partOfSpeech: "",
    ipa: "",
    explanation: "请在插件设置中启用 AI 翻译，以获得更准确的上下文释义。",
    alternatives: [],
    source: "离线兜底",
    selectedText
  });
}

function getContextualDictionaryMatch(text, context) {
  const word = normalizeSpaces(text).toLowerCase();
  const ctx = normalizeSpaces(context).toLowerCase();

  const entries = {
    bank: [
      {
        keywords: ["account", "loan", "money", "deposit", "finance", "credit", "cash"],
        translation: "银行",
        partOfSpeech: "名词",
        ipa: "/bæŋk/",
        explanation: "上下文含有金融、账户或贷款相关词，因此这里更可能表示“银行”。",
        alternatives: ["河岸", "依靠"]
      },
      {
        keywords: ["river", "water", "shore", "stream", "flood"],
        translation: "河岸",
        partOfSpeech: "名词",
        ipa: "/bæŋk/",
        explanation: "上下文含有河流或水域相关词，因此这里更可能表示“河岸”。",
        alternatives: ["银行", "依靠"]
      }
    ],
    charge: [
      {
        keywords: ["fee", "price", "cost", "bill", "payment"],
        translation: "收费",
        partOfSpeech: "动词/名词",
        ipa: "/tʃɑrdʒ/",
        explanation: "上下文含有费用或账单相关词，因此这里更可能表示“收费”。",
        alternatives: ["充电", "指控", "冲锋"]
      },
      {
        keywords: ["battery", "phone", "power", "electric", "plug"],
        translation: "充电",
        partOfSpeech: "动词",
        ipa: "/tʃɑrdʒ/",
        explanation: "上下文含有电池或电力相关词，因此这里更可能表示“充电”。",
        alternatives: ["收费", "指控", "冲锋"]
      },
      {
        keywords: ["court", "crime", "accuse", "police", "legal"],
        translation: "指控",
        partOfSpeech: "动词/名词",
        ipa: "/tʃɑrdʒ/",
        explanation: "上下文含有法律或犯罪相关词，因此这里更可能表示“指控”。",
        alternatives: ["收费", "充电", "冲锋"]
      }
    ],
    issue: [
      {
        keywords: ["problem", "bug", "fix", "trouble", "concern"],
        translation: "问题",
        partOfSpeech: "名词",
        ipa: "/ˈɪʃu/",
        explanation: "上下文含有问题或修复相关词，因此这里更可能表示“问题”。",
        alternatives: ["议题", "发布"]
      },
      {
        keywords: ["publish", "release", "statement", "notice", "announce"],
        translation: "发布",
        partOfSpeech: "动词",
        ipa: "/ˈɪʃu/",
        explanation: "上下文含有发布或公告相关词，因此这里更可能表示“发布”。",
        alternatives: ["问题", "议题"]
      }
    ]
  };

  const options = entries[word];
  if (!options) {
    return null;
  }

  return (
    options.find((option) => option.keywords.some((keyword) => ctx.includes(keyword))) ||
    options[0]
  );
}

function parseJsonObject(content) {
  if (!content) {
    throw new Error("AI 返回为空");
  }

  const cleaned = content
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (_error) {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("AI 返回格式无法解析");
  }
}

function normalizeTranslation(result) {
  return {
    selectedText: normalizeSpaces(result.selectedText),
    selectedKind: normalizeSpaces(result.selectedKind) || inferSelectionKind(result.selectedText),
    translation: normalizeSpaces(result.translation) || "暂未找到释义",
    partOfSpeech: normalizeSpaces(result.partOfSpeech),
    ipa: normalizeSpaces(result.ipa),
    explanation: normalizeSpaces(result.explanation),
    alternatives: Array.isArray(result.alternatives)
      ? result.alternatives.map(normalizeSpaces).filter(Boolean).slice(0, 3)
      : [],
    source: normalizeSpaces(result.source),
    confidence: normalizeSpaces(result.confidence),
    note: normalizeSpaces(result.note)
  };
}

function inferSelectionKind(text) {
  const normalized = normalizeSpaces(text);
  const words = normalized.match(/[A-Za-z][A-Za-z'-]*/g) || [];

  if (/[.!?。！？]$/.test(normalized) || words.length > 10) {
    return "sentence";
  }

  return words.length > 1 ? "phrase" : "word";
}

function normalizeSpaces(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}
