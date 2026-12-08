'use strict';
/**
 * MSE Desktop Background Script
 * Handles context menus, shortcut commands, and background gateway relay.
 */

chrome.runtime.onInstalled.addListener(() => {
  console.log('[MSE Desktop] Extension initialized v2.19.1');

  // Create context menu entry
  if (chrome.contextMenus) {
    chrome.contextMenus.create({
      id: 'mse_solve_selection',
      title: 'Ask MSE AI: "%s"',
      contexts: ['selection']
    });
  }
});

// Handle context menu clicks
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

// Handle keyboard shortcut commands
chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle_mse_panel') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0] && tabs[0].id) {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'MSE_TOGGLE_PANEL' });
      }
    });
  }
});

// Message relay
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request && request.type === 'GATEWAY_HEALTH') {
    fetch(request.url + '/health')
      .then(res => res.json())
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  return false;
});
