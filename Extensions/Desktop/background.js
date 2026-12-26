'use strict';





chrome.runtime.onInstalled.addListener(() => {
  console.log('[MSE Desktop] Extension initialized v1.0.0');


  if (chrome.contextMenus) {
    chrome.contextMenus.create({
      id: 'mse_solve_selection',
      title: 'Ask MSE AI: "%s"',
      contexts: ['selection']
    });
  }
});


if (chrome.contextMenus) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === 'mse_solve_selection' && tab && tab.id) {
      chrome.tabs.sendMessage(tab.id, {
        type: 'MSE_SOLVE_SELECTION',
        selectionText: info.selectionText
      });
    }
  });
}


chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle_mse_panel') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0] && tabs[0].id) {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'MSE_TOGGLE_PANEL' }, () => {
          void chrome.runtime.lastError;
        });
      }
    });
  }
});
