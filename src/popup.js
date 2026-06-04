const DEFAULT_SETTINGS = {
  autoPopup: true
};

const autoPopup = document.getElementById("autoPopup");
const optionsButton = document.getElementById("optionsButton");
const statusNode = document.getElementById("status");

chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
  autoPopup.checked = settings.autoPopup;
});

autoPopup.addEventListener("change", () => {
  chrome.storage.sync.set({ autoPopup: autoPopup.checked }, () => {
    statusNode.textContent = autoPopup.checked ? "已开启" : "已关闭";
  });
});

optionsButton.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});
