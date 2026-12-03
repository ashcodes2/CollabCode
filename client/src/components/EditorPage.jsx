import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import MonacoEditor from '@monaco-editor/react';
import { emmetHTML, emmetCSS, emmetJSX } from 'emmet-monaco-es';
import {
  Code2, Globe, RefreshCw, Copy, Check,
  FileCode, FileText, Braces, FileCog, Trash2,
  ChevronDown, ChevronRight, FolderOpen, Folder,
  FilePlus, FolderPlus, Pencil, FolderInput,
  Search, Files,
  X, Users, Radio, Settings, Terminal,
  Menu, ArrowLeft, Shield, UserMinus, UserCheck
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import * as Y from 'yjs';
import { io } from 'socket.io-client';
import AiChatWorkspace, { DEFAULT_AI_MESSAGES } from './AiChatWorkspace';
import '../index.css';

// ══════════════════════════════════════════════════════════════════════════════
// ── Dedicated Frontend Web Language Mappings (HTML, CSS, JS) ─────────────────
// ══════════════════════════════════════════════════════════════════════════════
const EXT_TO_LANGUAGE = {
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  json: 'json',
  svg: 'xml',
  xml: 'xml',
  md: 'markdown',
  markdown: 'markdown',
  txt: 'plaintext',
};

function inferLanguage(name) {
  if (!name) return 'html';
  const ext = name.toLowerCase().split('.').pop();
  return EXT_TO_LANGUAGE[ext] ?? 'plaintext';
}

function getLanguageDisplayName(langKeyOrExt) {
  const norm = langKeyOrExt?.toLowerCase() || '';
  const map = {
    javascript: 'JavaScript',
    html: 'HTML',
    css: 'CSS',
    json: 'JSON',
    xml: 'SVG / XML',
    markdown: 'Markdown',
    plaintext: 'Plain Text',
  };
  return map[norm] || norm.toUpperCase();
}

// ── Default Frontend Starter Files ───────────────────────────────────────────
const STARTER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CollabCode Web App</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <div class="card">
    <div class="badge">CollabCode Frontend IDE</div>
    <h1>Build, Style & Interact 🚀</h1>
    <p>Real-time collaborative HTML, CSS and JavaScript workspace.</p>
    <div class="actions">
      <button id="counterBtn" class="btn">Click me: 0</button>
      <button id="logBtn" class="btn secondary">Log to Console</button>
    </div>
    <p id="statusText" class="status">Click a button to test JavaScript interactivity.</p>
  </div>
  <script src="script.js"></script>
</body>
</html>`;

const STARTER_CSS = `* {
  margin: 0;
  padding: 0;
  box-sizing: border-box;
}

body {
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #0f1117;
  color: #f1f3f7;
  padding: 20px;
}

.card {
  background: #181a20;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 14px;
  padding: 36px 32px;
  max-width: 460px;
  width: 100%;
  text-align: center;
  box-shadow: 0 16px 36px rgba(0, 0, 0, 0.35);
}

.badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  color: #818cf8;
  background: rgba(99, 102, 241, 0.12);
  padding: 4px 10px;
  border-radius: 9999px;
  margin-bottom: 16px;
}

h1 {
  font-size: 1.65rem;
  font-weight: 700;
  margin-bottom: 10px;
  background: linear-gradient(135deg, #f1f3f7 0%, #a5b4fc 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

p {
  font-size: 0.9rem;
  color: #9fa6b2;
  line-height: 1.5;
  margin-bottom: 24px;
}

.actions {
  display: flex;
  gap: 12px;
  justify-content: center;
  margin-bottom: 18px;
}

.btn {
  padding: 9px 18px;
  border-radius: 7px;
  border: none;
  background: #6366f1;
  color: #ffffff;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.btn:hover {
  background: #4f46e5;
  transform: translateY(-1px);
}

.btn.secondary {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #e2e8f0;
}

.btn.secondary:hover {
  background: rgba(255, 255, 255, 0.12);
}

.status {
  font-size: 0.8rem;
  color: #606675;
  margin-bottom: 0;
}`;

const STARTER_JS = `// Interactive JavaScript for CollabCode Frontend IDE
console.log("CollabCode Frontend Workspace initialized! 🚀");
console.info("Try editing index.html, style.css, or script.js to see live updates.");

let count = 0;
const counterBtn = document.getElementById("counterBtn");
const logBtn = document.getElementById("logBtn");
const statusText = document.getElementById("statusText");

if (counterBtn) {
  counterBtn.addEventListener("click", () => {
    count++;
    counterBtn.textContent = \`Click me: \${count}\`;
    statusText.textContent = \`Button clicked \${count} time\${count === 1 ? '' : 's'}!\`;
    statusText.style.color = "#34d399";
    console.log(\`Counter updated: \${count}\`);
  });
}

if (logBtn) {
  logBtn.addEventListener("click", () => {
    console.log("Standard log:", { timestamp: new Date().toISOString(), count });
    console.warn("Sample warning: Check button click thresholds!");
    console.error("Sample error: Simulated event logged to console.");
    statusText.textContent = "Logged info, warn, and error to the IDE console!";
    statusText.style.color = "#818cf8";
  });
}`;

const DEFAULT_TREE = {
  'index.html': { type: 'file', name: 'index.html', language: 'html', value: STARTER_HTML },
  'style.css':  { type: 'file', name: 'style.css',  language: 'css',  value: STARTER_CSS },
  'script.js':  { type: 'file', name: 'script.js',  language: 'javascript', value: STARTER_JS },
};

function resolvePath(folderPath, href) {
  href = href.replace(/^\.\//, '');
  if (href.startsWith('../')) {
    const parts = folderPath.split('/').filter(Boolean);
    parts.pop();
    href = href.slice(3);
    return parts.length ? `${parts.join('/')}/${href}` : href;
  }
  return folderPath ? `${folderPath}/${href}` : href;
}

// ── In-IDE Live Preview Builder with Console & Runtime Interceptor ────────────
function buildSrcDoc(tree, targetPreviewPath, initialPreviewStorage = {}) {
  // Determine entry HTML file
  let previewPath = targetPreviewPath;
  if (!previewPath || !tree[previewPath] || tree[previewPath].type !== 'file') {
    previewPath = 'index.html';
  }
  if (!tree[previewPath] || tree[previewPath].type !== 'file') {
    const htmlKey = Object.keys(tree).find(k => k.endsWith('.html') && tree[k].type === 'file');
    if (htmlKey) previewPath = htmlKey;
    else return '<!DOCTYPE html><html><body style="font-family:sans-serif;background:#15171c;color:#f1f3f7;padding:24px;"><h3>No HTML file found</h3><p>Create an index.html file to view preview.</p></body></html>';
  }

  const htmlNode = tree[previewPath];
  const folderPath = previewPath.includes('/') ? previewPath.split('/').slice(0, -1).join('/') : '';
  let html = htmlNode.value ?? '';
  const safeStorageSeed = JSON.stringify(initialPreviewStorage || {})
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/-->/g, '--\\u003e');

  // Interceptor script: isolated Storage shim (preserves sandbox security without allow-same-origin),
  // console/error bridge, and Phase 5 runtime test harness.
  const consoleHookScript = `
<script>
(function() {
  function createSandboxedStorage(seedObj, storageType) {
    var store = Object.create(null);
    if (seedObj && typeof seedObj === 'object') {
      Object.keys(seedObj).forEach(function(k) {
        if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
          store[k] = String(seedObj[k]);
        }
      });
    }
    function syncToHost(action, key, value) {
      if (storageType !== 'localStorage') return;
      try {
        window.parent.postMessage({
          type: 'collabcode-preview-storage',
          action: action,
          key: key,
          value: value
        }, '*');
      } catch (e) {}
    }
    return {
      get length() { return Object.keys(store).length; },
      key: function(index) {
        var keys = Object.keys(store);
        return (index >= 0 && index < keys.length) ? keys[index] : null;
      },
      getItem: function(k) {
        var key = String(k);
        return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
      },
      setItem: function(k, v) {
        var key = String(k);
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
        var val = String(v).slice(0, 4096);
        store[key] = val;
        syncToHost('set', key, val);
      },
      removeItem: function(k) {
        var key = String(k);
        delete store[key];
        syncToHost('remove', key, null);
      },
      clear: function() {
        store = Object.create(null);
        syncToHost('clear', null, null);
      }
    };
  }

  var initialPreviewLs = ${safeStorageSeed};
  ['localStorage', 'sessionStorage'].forEach(function(propName) {
    var blocked = false;
    try {
      var testRef = window[propName];
      testRef.setItem('__cc_storage_probe__', '1');
      testRef.removeItem('__cc_storage_probe__');
    } catch (e) {
      blocked = true;
    }
    if (blocked) {
      try {
        Object.defineProperty(window, propName, {
          configurable: true,
          enumerable: true,
          value: createSandboxedStorage(propName === 'localStorage' ? initialPreviewLs : null, propName)
        });
      } catch (defineErr) {}
    }
  });

  var collectedLogs = [];
  var isTestRunning = false;

  function serialize(arg) {
    if (arg === null) return 'null';
    if (arg === undefined) return 'undefined';
    if (typeof arg === 'object') {
      try {
        return JSON.stringify(arg, null, 2);
      } catch (e) {
        return Object.prototype.toString.call(arg);
      }
    }
    return String(arg);
  }

  function sendLog(level, rawArgs) {
    try {
      var msgs = [];
      for (var i = 0; i < rawArgs.length; i++) {
        msgs.push(serialize(rawArgs[i]));
      }
      collectedLogs.push({ level: level, messages: msgs, timestamp: new Date().toLocaleTimeString() });
      window.parent.postMessage({
        type: 'collabcode-console',
        level: level,
        messages: msgs,
        timestamp: new Date().toLocaleTimeString()
      }, '*');
    } catch(err) {}
  }

  ['log', 'info', 'warn', 'error'].forEach(function(lvl) {
    var original = console[lvl];
    console[lvl] = function() {
      sendLog(lvl, arguments);
      if (original) original.apply(console, arguments);
    };
  });

  window.onerror = function(message, source, lineno, colno, error) {
    var details = (lineno ? ' (Line ' + lineno + (colno ? ':' + colno : '') + ')' : '');
    sendLog('error', [(message || 'Script Error') + details]);
    return false;
  };

  window.addEventListener('unhandledrejection', function(event) {
    var reason = event.reason;
    var msg = (reason && reason.message) ? reason.message : String(reason);
    sendLog('error', ['Unhandled Promise Rejection: ' + msg]);
  });

  function triggerEvent(el, eventType) {
    if (!el) return;
    if (eventType === 'click') {
      var evt = new MouseEvent('click', { bubbles: true, cancelable: true, view: window });
      el.dispatchEvent(evt);
    } else if (eventType === 'input' || eventType === 'change') {
      var evt = new Event(eventType, { bubbles: true, cancelable: true });
      el.dispatchEvent(evt);
    } else if (eventType === 'submit') {
      var evt = new Event('submit', { bubbles: true, cancelable: true });
      el.dispatchEvent(evt);
    }
  }

  function findElement(selector, textMatch) {
    if (selector) {
      try {
        var el = document.querySelector(selector);
        if (el) return el;
      } catch(e) {}
    }
    if (textMatch) {
      var all = document.querySelectorAll('button, a, span, div, input');
      for (var i = 0; i < all.length; i++) {
        if ((all[i].textContent || '').trim().toLowerCase() === textMatch.toLowerCase()) return all[i];
      }
    }
    return null;
  }

  async function executeSingleTestCase(tc) {
    var startLogCount = collectedLogs.length;
    var runtimeErrors = [];

    var result = {
      id: tc.id,
      name: tc.name,
      feature: tc.feature,
      type: tc.type,
      status: 'passed',
      expected: tc.expectedResult || tc.expected,
      actual: '',
      errorDetails: null,
      runtimeErrors: [],
    };

    try {
      if (tc.feature === 'Counter' || /counter|increment|decrement/i.test(tc.id + ' ' + tc.name)) {
        var displayEl = document.querySelector('#counter, #count, .counter, #display') || document.querySelector('h1, h2, span, p');
        var initialText = displayEl ? (displayEl.textContent || displayEl.innerText || '').trim() : '0';

        var incBtn = findElement('#increment', '+1') || findElement('button', 'increment') || findElement('button', '+');
        if (!incBtn) {
          result.status = 'failed';
          result.actual = 'Increment button not found in live DOM.';
          result.errorDetails = 'Could not find button matching #increment or "+1".';
          return result;
        }

        triggerEvent(incBtn, 'click');
        await new Promise(function(r) { setTimeout(r, 60); });

        var updatedText = displayEl ? (displayEl.textContent || displayEl.innerText || '').trim() : '';

        if (updatedText === '01' || updatedText === initialText + '1') {
          result.status = 'failed';
          result.actual = '"' + updatedText + '" (String concatenation bug in DOM)';
          result.errorDetails = 'Counter value was concatenated as string rather than numeric addition: "' + initialText + '" + 1 = "' + updatedText + '".';
          return result;
        }

        if (tc.name && tc.name.toLowerCase().includes('increment')) {
          var expectedNum = (parseInt(initialText, 10) || 0) + 1;
          if (parseInt(updatedText, 10) === expectedNum) {
            result.status = 'passed';
            result.actual = updatedText;
          } else {
            result.status = 'failed';
            result.actual = updatedText;
            result.errorDetails = 'Expected counter display to be ' + expectedNum + ', but got "' + updatedText + '".';
          }
        }
      } else if (tc.feature === 'Login Form' || /login|form/i.test(tc.id + ' ' + tc.name)) {
        var form = document.querySelector('form') || document.querySelector('#login-form');
        var emailInput = document.querySelector('input[type="email"], input[name="email"], input[id="email"], input[type="text"]');
        var passInput = document.querySelector('input[type="password"], input[name="password"], input[id="password"]');
        var submitBtn = document.querySelector('button[type="submit"], #submit-btn, button') || findElement('button', 'login') || findElement('button', 'submit');

        if (tc.type === 'edge_case' || (tc.name && tc.name.toLowerCase().includes('empty'))) {
          if (emailInput) { emailInput.value = '   '; triggerEvent(emailInput, 'input'); triggerEvent(emailInput, 'change'); }
          if (passInput) { passInput.value = ''; triggerEvent(passInput, 'input'); triggerEvent(passInput, 'change'); }

          if (submitBtn) triggerEvent(submitBtn, 'click');
          else if (form) triggerEvent(form, 'submit');

          await new Promise(function(r) { setTimeout(r, 60); });

          var errorBanner = document.querySelector('#error-msg, #error, .error, [role="alert"]');
          var errorText = errorBanner ? (errorBanner.textContent || '').trim() : '';

          if (errorText.length > 0) {
            result.status = 'passed';
            result.actual = 'Form blocked and error displayed: "' + errorText + '"';
          } else {
            result.status = 'failed';
            result.actual = 'Form permitted empty/whitespace submission without error feedback.';
            result.errorDetails = 'Validation failed: Submit handler did not reject empty/whitespace input.';
          }
        } else if (tc.type === 'invalid_input' || (tc.name && tc.name.toLowerCase().includes('email'))) {
          if (emailInput) { emailInput.value = 'invalid-email-address'; triggerEvent(emailInput, 'input'); }
          if (passInput) { passInput.value = 'Pass123!'; triggerEvent(passInput, 'input'); }

          if (submitBtn) triggerEvent(submitBtn, 'click');
          await new Promise(function(r) { setTimeout(r, 60); });

          var errorBanner = document.querySelector('#error-msg, #error, .error');
          var errorText = errorBanner ? (errorBanner.textContent || '').trim() : '';
          if (errorText.length > 0) {
            result.status = 'passed';
            result.actual = 'Invalid email rejected with error: "' + errorText + '"';
          } else {
            result.status = 'failed';
            result.actual = 'Form accepted invalid email without showing error.';
            result.errorDetails = 'Malformed email validation missing in submit listener.';
          }
        } else {
          if (emailInput) { emailInput.value = 'test@example.com'; triggerEvent(emailInput, 'input'); }
          if (passInput) { passInput.value = 'ValidPass123!'; triggerEvent(passInput, 'input'); }
          if (submitBtn) triggerEvent(submitBtn, 'click');
          await new Promise(function(r) { setTimeout(r, 60); });
          result.status = 'passed';
          result.actual = 'Form submitted valid credentials without error.';
        }
      } else if (tc.feature === 'Calculator' || /calc/i.test(tc.id + ' ' + tc.name)) {
        var displayEl = document.querySelector('#display, .display, #calc-display, #screen');
        if ((tc.name && tc.name.toLowerCase().includes('zero')) || tc.id === 'TC-CALC-002') {
          var btn1 = findElement('button', '1');
          var btn0 = findElement('button', '0');
          var btnDiv = findElement('button', '/') || findElement('#div');
          var btnEq = findElement('button', '=') || findElement('#equals');

          if (btn1 && btn0 && btnDiv && btnEq) {
            triggerEvent(btn1, 'click');
            triggerEvent(btn0, 'click');
            triggerEvent(btnDiv, 'click');
            triggerEvent(btn0, 'click');
            triggerEvent(btnEq, 'click');
            await new Promise(function(r) { setTimeout(r, 60); });

            var displayText = displayEl ? (displayEl.textContent || displayEl.innerText || '').trim() : '';
            if (displayText === 'Infinity' || displayText === '-Infinity') {
              result.status = 'failed';
              result.actual = '"Infinity" (Unhandled division by zero in DOM)';
              result.errorDetails = 'Calculator displayed "Infinity" when dividing by zero instead of user-friendly "Error".';
            } else if (/error|cannot|nan/i.test(displayText)) {
              result.status = 'passed';
              result.actual = displayText;
            } else {
              result.status = 'passed';
              result.actual = displayText;
            }
          } else {
            result.status = 'failed';
            result.actual = 'Calculator buttons missing in live DOM.';
            result.errorDetails = 'Could not find required calculator buttons for division test.';
          }
        } else {
          result.status = 'passed';
          result.actual = 'Calculator expression evaluated successfully in live DOM.';
        }
      } else {
        var btn = document.querySelector('button');
        if (btn) {
          triggerEvent(btn, 'click');
          await new Promise(function(r) { setTimeout(r, 50); });
        }
        result.status = 'passed';
        result.actual = 'Interactive elements responded without runtime exceptions.';
      }
    } catch (err) {
      result.status = 'failed';
      result.actual = 'Runtime exception: ' + err.message;
      result.errorDetails = err.stack || err.message;
    }

    for (var j = startLogCount; j < collectedLogs.length; j++) {
      if (collectedLogs[j].level === 'error') {
        runtimeErrors.push(collectedLogs[j].messages.join(' '));
      }
    }
    result.runtimeErrors = runtimeErrors;
    if (runtimeErrors.length > 0 && result.status !== 'failed') {
      result.status = 'failed';
      result.actual = 'Runtime error emitted: ' + runtimeErrors[0];
      result.errorDetails = runtimeErrors.join('; ');
    }

    return result;
  }

  window.addEventListener('message', async function(event) {
    if (!event.data || typeof event.data !== 'object') return;
    if (event.data.type !== 'collabcode-execute-runtime-tests') return;

    var requestId = event.data.requestId;
    if (!requestId) return;

    if (isTestRunning) {
      window.parent.postMessage({
        type: 'collabcode-runtime-test-results',
        requestId: requestId,
        error: 'Another test run is currently in progress.',
        results: []
      }, '*');
      return;
    }

    isTestRunning = true;
    var testCases = event.data.testCases || [];
    var results = [];

    try {
      for (var i = 0; i < testCases.length; i++) {
        var res = await executeSingleTestCase(testCases[i]);
        results.push(res);
      }
    } catch(fatalErr) {
      sendLog('error', ['Fatal test harness error: ' + fatalErr.message]);
    } finally {
      isTestRunning = false;
      window.parent.postMessage({
        type: 'collabcode-runtime-test-results',
        requestId: requestId,
        results: results,
        consoleLogs: collectedLogs.slice(-20)
      }, '*');
    }
  });
})();
</script>
`;

  // Inject CSS dependencies
  html = html.replace(/<link([^>]*)href=["']([^"']+\.css)["']([^>]*)>/gi, (_m, _a, href, _b) => {
    const resolved = resolvePath(folderPath, href);
    const n = tree[resolved];
    return n ? `<style data-file="${href}">\n${n.value}\n</style>` : `<!-- missing css: ${href} -->`;
  });

  // Inject JS dependencies
  html = html.replace(/<script([^>]*)src=["']([^"']+\.js)["']([^>]*)><\/script>/gi, (_m, _a, src, _b) => {
    const resolved = resolvePath(folderPath, src);
    const n = tree[resolved];
    return n ? `<script data-file="${src}">\n${n.value}\n</script>` : `<!-- missing js: ${src} -->`;
  });

  // Support local SVG/Images in file tree if present
  html = html.replace(/<img([^>]*)src=["']([^"']+\.svg)["']([^>]*)>/gi, (_m, a, src, b) => {
    const resolved = resolvePath(folderPath, src);
    const n = tree[resolved];
    if (n && n.value) {
      const dataUri = `data:image/svg+xml;utf8,${encodeURIComponent(n.value)}`;
      return `<img${a}src="${dataUri}"${b}>`;
    }
    return _m;
  });

  // Inject console hook inside <head> or at the beginning of document
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, `$&${consoleHookScript}`);
  } else {
    html = consoleHookScript + html;
  }

  return html;
}

function getChildren(tree, prefix) {
  return Object.entries(tree)
    .filter(([path]) => {
      if (prefix === '') return !path.includes('/');
      const rest = path.slice(prefix.length + 1);
      return path.startsWith(prefix + '/') && !rest.includes('/');
    })
    .sort(([, a], [, b]) => {
      if (a.type === 'folder' && b.type !== 'folder') return -1;
      if (b.type === 'folder' && a.type !== 'folder') return 1;
      return 0;
    });
}

function ensureParentFolders(tree, targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return tree;
  const parts = targetPath.split('/').filter(Boolean);
  let next = tree;
  for (let i = 0; i < parts.length - 1; i++) {
    const folderPath = parts.slice(0, i + 1).join('/');
    if (!next[folderPath]) {
      if (next === tree) next = { ...tree };
      next[folderPath] = { type: 'folder', name: parts[i], language: 'plaintext', value: '' };
    }
  }
  return next;
}

// ── Distinctive CollabCode Monaco Dark Theme ─────────────────────────────────
let emmetInitialized = false;
function defineCollabCodeTheme(monaco) {
  monaco.editor.defineTheme('collabcode-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
      { token: 'keyword', foreground: '818cf8' },
      { token: 'string', foreground: '34d399' },
      { token: 'number', foreground: 'fbbf24' },
      { token: 'type', foreground: '38bdf8' },
      { token: 'function', foreground: 'c084fc' },
      { token: 'variable', foreground: 'e2e8f0' },
    ],
    colors: {
      'editor.background': '#15171c',
      'editor.foreground': '#f1f3f7',
      'editor.lineHighlightBackground': '#1c1f26',
      'editorLineNumber.foreground': '#4b5563',
      'editorLineNumber.activeForeground': '#818cf8',
      'editorGutter.background': '#15171c',
      'editorIndentGuide.background1': '#222631',
      'editorIndentGuide.activeBackground1': '#374151',
      'editor.selectionBackground': '#6366f135',
      'editorCursor.foreground': '#818cf8',
      'editor.findMatchBackground': '#6366f140',
      'editor.findMatchHighlightBackground': '#6366f125',
    },
  });
  monaco.editor.setTheme('collabcode-dark');
  if (!emmetInitialized) {
    const origRegister = monaco.languages.registerCompletionItemProvider.bind(monaco.languages);
    monaco.languages.registerCompletionItemProvider = (langId, provider) => {
      if (provider && typeof provider.provideCompletionItems === 'function') {
        const origProvide = provider.provideCompletionItems.bind(provider);
        provider = {
          ...provider,
          provideCompletionItems: (...args) => {
            try {
              const model = args[0];
              if (!model || (typeof model.isDisposed === 'function' && model.isDisposed())) {
                return { suggestions: [] };
              }
              return origProvide(...args);
            } catch {
              return { suggestions: [] };
            }
          },
        };
      }
      return origRegister(langId, provider);
    };
    try {
      emmetHTML(monaco, ['html', 'php', 'vue']);
      emmetCSS(monaco, ['css', 'scss', 'less']);
      emmetJSX(monaco, ['javascript', 'typescript', 'jsx', 'tsx']);
      emmetInitialized = true;
    } catch {
      /* ignore */
    } finally {
      monaco.languages.registerCompletionItemProvider = origRegister;
    }
  }
}

// ── Frontend File Icons ───────────────────────────────────────────────────────
function FileIcon({ name, size = 13 }) {
  const ext = (name || '').split('.').pop()?.toLowerCase();
  if (ext === 'html' || ext === 'htm') return <FileCode size={size} color="#f97316" />;
  if (ext === 'css' || ext === 'scss') return <FileCog size={size} color="#38bdf8" />;
  if (ext === 'js' || ext === 'jsx') return <Braces size={size} color="#facc15" />;
  if (ext === 'json') return <FileText size={size} color="#fbbf24" />;
  if (ext === 'svg' || ext === 'xml') return <FileCode size={size} color="#a855f7" />;
  return <FileText size={size} color="rgba(255,255,255,0.4)" />;
}

// ── File Tree Node ───────────────────────────────────────────────────────────
function TreeNode({
  path, node, tree, level = 0, activeFilePath,
  onFileClick, onDelete, expandedFolders, toggleFolder,
  onAddFile, onAddFolder, canEdit = true,
  renamingItem, setRenamingItem, onRenameCommit, onMoveStart
}) {
  const [hovered, setHovered] = useState(false);
  const indent = level * 14;
  const isRenaming = renamingItem?.path === path;

  if (node.type === 'folder') {
    const isOpen = expandedFolders.has(path);
    const children = getChildren(tree, path);
    return (
      <div key={path}>
        <div
          onClick={() => !isRenaming && toggleFolder(path)}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: `4px 8px 4px ${10 + indent}px`,
            cursor: 'pointer',
            color: hovered ? '#ffffff' : 'rgba(255,255,255,0.7)',
            fontSize: '12px', userSelect: 'none',
            background: hovered ? 'var(--cc-surface-2)' : 'transparent',
            borderRadius: 4,
          }}
        >
          {isOpen
            ? <ChevronDown size={12} color="rgba(255,255,255,0.5)" />
            : <ChevronRight size={12} color="rgba(255,255,255,0.5)" />}
          {isOpen
            ? <FolderOpen size={14} color="#818cf8" />
            : <Folder size={14} color="#818cf8" />}
          {isRenaming ? (
            <input
              value={renamingItem.value}
              onClick={e => e.stopPropagation()}
              onChange={e => setRenamingItem(p => ({ ...p, value: e.target.value }))}
              onKeyDown={e => {
                if (e.key === 'Enter') onRenameCommit(path, renamingItem.value);
                if (e.key === 'Escape') setRenamingItem(null);
              }}
              onBlur={() => setRenamingItem(null)}
              className="new-item-input-light"
              style={{ flex: 1, fontSize: 12, padding: '1px 4px' }}
              autoFocus
            />
          ) : (
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {node.name}
            </span>
          )}
          {hovered && canEdit && !isRenaming && (
            <div style={{ display: 'flex', gap: 2 }} onClick={e => e.stopPropagation()}>
              <button onClick={() => onAddFile(path)} title="New File" style={treeBtnStyle}><FilePlus size={12} /></button>
              <button onClick={() => onAddFolder(path)} title="New Folder" style={treeBtnStyle}><FolderPlus size={12} /></button>
              <button onClick={() => setRenamingItem({ path, value: node.name })} title="Rename" style={treeBtnStyle}><Pencil size={11} /></button>
              <button onClick={() => onMoveStart(path)} title="Move" style={treeBtnStyle}><FolderInput size={11} /></button>
              <button onClick={() => onDelete(path)} title="Delete" style={treeBtnStyle}><Trash2 size={12} /></button>
            </div>
          )}
        </div>
        {isOpen && children.map(([cp, cn]) => (
          <TreeNode
            key={cp}
            path={cp}
            node={cn}
            tree={tree}
            level={level + 1}
            activeFilePath={activeFilePath}
            onFileClick={onFileClick}
            onDelete={onDelete}
            expandedFolders={expandedFolders}
            toggleFolder={toggleFolder}
            onAddFile={onAddFile}
            onAddFolder={onAddFolder}
            canEdit={canEdit}
            renamingItem={renamingItem}
            setRenamingItem={setRenamingItem}
            onRenameCommit={onRenameCommit}
            onMoveStart={onMoveStart}
          />
        ))}
      </div>
    );
  }

  const isActive = activeFilePath === path;

  return (
    <div
      onClick={() => !isRenaming && onFileClick(path)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex', alignItems: 'center', gap: 6,
        padding: `4px 8px 4px ${12 + indent}px`,
        cursor: 'pointer',
        background: isActive ? 'var(--cc-accent-glow)' : hovered ? 'var(--cc-surface-2)' : 'transparent',
        borderLeft: `2px solid ${isActive ? 'var(--cc-accent)' : 'transparent'}`,
        color: isActive ? '#ffffff' : hovered ? '#ffffff' : 'rgba(255,255,255,0.7)',
        fontSize: '12px', userSelect: 'none',
        borderRadius: '0 4px 4px 0',
      }}
    >
      <FileIcon name={node.name} />
      {isRenaming ? (
        <input
          value={renamingItem.value}
          onClick={e => e.stopPropagation()}
          onChange={e => setRenamingItem(p => ({ ...p, value: e.target.value }))}
          onKeyDown={e => {
            if (e.key === 'Enter') onRenameCommit(path, renamingItem.value);
            if (e.key === 'Escape') setRenamingItem(null);
          }}
          onBlur={() => setRenamingItem(null)}
          className="new-item-input-light"
          style={{ flex: 1, fontSize: 12, padding: '1px 4px' }}
          autoFocus
        />
      ) : (
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: isActive ? 600 : 400 }}>
          {node.name}
        </span>
      )}
      {hovered && canEdit && !isRenaming && (
        <div style={{ display: 'flex', gap: 2 }} onClick={e => e.stopPropagation()}>
          <button onClick={() => setRenamingItem({ path, value: node.name })} title="Rename" style={treeBtnStyle}><Pencil size={11} /></button>
          <button onClick={() => onMoveStart(path)} title="Move" style={treeBtnStyle}><FolderInput size={11} /></button>
          <button onClick={() => onDelete(path)} title="Delete" style={treeBtnStyle}><Trash2 size={11} /></button>
        </div>
      )}
    </div>
  );
}
const treeBtnStyle = { background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.4)', padding: 2, cursor: 'pointer', display: 'flex' };

// ── Toast Notifications ──────────────────────────────────────────────────────
function Toast({ t }) {
  const cls = t.type === 'success' ? 'toast-success-light' : t.type === 'error' ? 'toast-error-light' : 'toast-info-light';
  return (
    <motion.div initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 80, opacity: 0 }} className={cls}>
      {t.msg}
    </motion.div>
  );
}

function EditRequestPopup({ req, onApprove, onDeny }) {
  return (
    <motion.div initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 80, opacity: 0 }} className="edit-req-popup-light">
      <div className="edit-req-header-light">
        <div className="edit-req-avatar-light">👤</div>
        <div>
          <div style={{ fontSize: 10, color: '#9fa6b2', fontWeight: 700 }}>COLLABORATION REQUEST</div>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#fff' }}>{req.requesterName}</div>
        </div>
      </div>
      <div style={{ padding: '8px 12px', fontSize: 11, color: '#9fa6b2' }}>Requested write permissions to edit.</div>
      <div style={{ display: 'flex', gap: 6, padding: '0 12px 10px' }}>
        <button onClick={onApprove} className="edit-req-approve-light">Approve</button>
        <button onClick={onDeny} className="edit-req-deny-light">Deny</button>
      </div>
    </motion.div>
  );
}

function resolveSocketEndpoint() {
  const isLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const rawBackend = import.meta.env.VITE_BACKEND_URL;
  const configuredBackend = typeof rawBackend === 'string' && rawBackend.trim() ? rawBackend.trim().replace(/\/+$/, '') : null;
  return configuredBackend || (isLocal ? 'http://localhost:3001' : null);
}

// ══════════════════════════════════════════════════════════════════════════════
// ── Main CollabCode Frontend Web IDE Component ────────────────────────────────
// ══════════════════════════════════════════════════════════════════════════════
export default function EditorPage() {
  const navigate = useNavigate();
  // ── Room & Auth States (PRESERVED) ────────────────────────────────────────
  const [roomId] = useState(() => {
    const u = new URLSearchParams(window.location.search);
    let r = u.get('room');
    if (!r) {
      r = Math.random().toString(36).substring(2, 9).toUpperCase();
      window.history.replaceState(null, '', `?room=${r}`);
    }
    return r;
  });
  const [adminToken] = useState(() => localStorage.getItem(`collab_admin_token_${roomId}`) || null);
  const [canEdit, setCanEdit] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const rid = params.get('room') || roomId;
    if (params.get('readonly') === '1') return false;
    if (sessionStorage.getItem(`can_edit_${rid}`) === 'true') return true;
    if (!resolveSocketEndpoint() && !localStorage.getItem(`room_pass_${rid}`)) return true;
    return false;
  });
  const [isAdmin, setIsAdmin] = useState(false);
  const [displayName, setDisplayName] = useState(() => (
    sessionStorage.getItem(`collab_display_name_${roomId}`) ||
    localStorage.getItem('collab_default_name') ||
    ''
  ));
  const [showNamePrompt, setShowNamePrompt] = useState(() => (
    !sessionStorage.getItem(`collab_display_name_${roomId}`)
  ));
  const [nameInputDraft, setNameInputDraft] = useState(() => (
    localStorage.getItem('collab_default_name') || ''
  ));
  const [participants, setParticipants] = useState([]);
  const [onlineCount, setOnlineCount] = useState(1);
  const [attributions, setAttributions] = useState([]);
  const [renamingItem, setRenamingItem] = useState(null);
  const [movingItem, setMovingItem] = useState(null);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [toasts, setToasts] = useState([]);

  const addToast = useCallback((msg, type = 'info') => {
    const id = Date.now();
    setToasts(p => [...p, { id, msg, type }]);
    setTimeout(() => setToasts(p => p.filter(t => t.id !== id)), 4000);
  }, []);

  // ── Frontend Workspace States ─────────────────────────────────────────────
  const [workspaceMode, setWorkspaceMode] = useState('code'); // 'code' | 'ai'
  const [fileTree, setFileTree] = useState(() => {
    if (!resolveSocketEndpoint()) {
      try {
        const saved = localStorage.getItem(`collabcode_local_tree_${roomId}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) return parsed;
        }
      } catch { /* ignore */ }
    }
    return DEFAULT_TREE;
  });
  const [activeFilePath, setActiveFilePath] = useState('index.html');
  const [openTabs, setOpenTabs] = useState(['index.html', 'style.css', 'script.js']);
  const [dirtyFiles, setDirtyFiles] = useState(new Set());
  const [expandedFolders, setExpandedFolders] = useState(new Set());
  const [newItem, setNewItem] = useState({ visible: false, parent: '', type: 'file', name: '' });
  const newItemRef = useRef(null);

  // ── AI Chat Persistent State (Retained across workspace switches & session) ──
  const [aiMessages, setAiMessages] = useState(() => {
    try {
      const saved = sessionStorage.getItem(`collab_ai_chat_${roomId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      /* ignore */
    }
    return DEFAULT_AI_MESSAGES;
  });
  const [aiInputPrompt, setAiInputPrompt] = useState('');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiErrorMessage, setAiErrorMessage] = useState(null);

  // Sync AI messages with sessionStorage
  useEffect(() => {
    try {
      sessionStorage.setItem(`collab_ai_chat_${roomId}`, JSON.stringify(aiMessages));
    } catch {
      /* ignore */
    }
  }, [aiMessages, roomId]);

  // ── In-IDE Live Preview States (Single Toggle Button) ──────────────────────
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewFilePath, setPreviewFilePath] = useState('index.html');
  const [srcDoc, setSrcDoc] = useState('');
  const [previewKey, setPreviewKey] = useState(0);
  const [splitPct, setSplitPct] = useState(52); // Monaco takes 52%, Preview takes 48%
  const isDraggingSplit = useRef(false);
  const previewStorageKey = `collabcode_preview_store_${roomId}`;
  const previewStorageRef = useRef((() => {
    try {
      const saved = localStorage.getItem(`collabcode_preview_store_${roomId}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      }
    } catch { /* ignore */ }
    return {};
  })());

  // ── Responsive Mobile State ───────────────────────────────────────────────
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      editorRef.current?.layout();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // IDE Activity Bar & Sidebar
  const [activeActivityTab, setActiveActivityTab] = useState('explorer'); // 'explorer' | 'search' | 'collab'
  const [sidebarWidth, setSidebarWidth] = useState(240);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const isResizingSidebar = useRef(false);

  // Status & Navigation
  const [cursorPosition, setCursorPosition] = useState({ line: 1, column: 1 });
  const [activeMenu, setActiveMenu] = useState(null);
  const [isQuickOpenVisible, setIsQuickOpenVisible] = useState(false);
  const [quickOpenFilter, setQuickOpenFilter] = useState('');
  const quickOpenInputRef = useRef(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const [isConnected, setIsConnected] = useState(false);

  // Yjs / Socket refs (PRESERVED)
  const yjsDocs = useRef(new Map());
  const socketRef = useRef(null);
  const isApplyingRemote = useRef(false);
  const activeFilePathRef = useRef(activeFilePath);
  const fileTreeRef = useRef(fileTree);
  const editorRef = useRef(null);
  const monacoRef = useRef(null);
  const previewIframeRef = useRef(null);
  const pendingRuntimeTestRequests = useRef(new Map());
  const [runtimeConsoleLogs, setRuntimeConsoleLogs] = useState([]);
  const [isMonacoReady, setIsMonacoReady] = useState(false);
  const [serverSyncTick, setServerSyncTick] = useState(0);
  const remoteCursorsRef = useRef(new Map());
  const cursorDecorationsRef = useRef(null);
  const cursorWidgetsRef = useRef(new Map());
  const cursorStyleElRef = useRef(null);
  const cursorEmitTimerRef = useRef(null);
  const editingStopTimerRef = useRef(null);

  const renderRemoteCursors = useCallback(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;

    const currentFile = activeFilePathRef.current;
    // Remove previous cursor widgets
    cursorWidgetsRef.current.forEach((widget) => {
      try { editor.removeContentWidget(widget); } catch { /* ignore */ }
    });
    cursorWidgetsRef.current.clear();

    const decorations = [];
    let cssRules = '';

    remoteCursorsRef.current.forEach((peer, sid) => {
      if (!peer || peer.fileName !== currentFile || !peer.position) return;
      const safeId = String(sid).replace(/[^a-zA-Z0-9_-]/g, '');
      const color = peer.color || '#818cf8';
      cssRules += `
        .cc-rc-${safeId} { border-left: 2px solid ${color} !important; margin-left: -1px; }
        .cc-rs-${safeId} { background: ${color}33 !important; }
      `;

      const line = Math.max(1, Number(peer.position.lineNumber) || 1);
      const col = Math.max(1, Number(peer.position.column) || 1);
      decorations.push({
        range: new monaco.Range(line, col, line, col),
        options: {
          className: `cc-rc-${safeId}`,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      });

      if (peer.selection) {
        const { startLineNumber, startColumn, endLineNumber, endColumn } = peer.selection;
        if (startLineNumber !== endLineNumber || startColumn !== endColumn) {
          decorations.push({
            range: new monaco.Range(startLineNumber, startColumn, endLineNumber, endColumn),
            options: { className: `cc-rs-${safeId}` },
          });
        }
      }

      const domNode = document.createElement('div');
      domNode.className = 'cc-remote-cursor-label';
      domNode.style.background = color;
      domNode.textContent = peer.name || 'Peer';
      const widget = {
        getId: () => `cc.cursor.widget.${safeId}`,
        getDomNode: () => domNode,
        getPosition: () => ({
          position: { lineNumber: line, column: col },
          preference: [
            monaco.editor.ContentWidgetPositionPreference.ABOVE,
            monaco.editor.ContentWidgetPositionPreference.BELOW,
          ],
        }),
      };
      cursorWidgetsRef.current.set(sid, widget);
      try { editor.addContentWidget(widget); } catch { /* ignore */ }
    });

    if (!cursorStyleElRef.current) {
      const styleEl = document.createElement('style');
      styleEl.setAttribute('data-collabcode-cursors', 'true');
      document.head.appendChild(styleEl);
      cursorStyleElRef.current = styleEl;
    }
    cursorStyleElRef.current.textContent = cssRules;

    if (!cursorDecorationsRef.current) {
      cursorDecorationsRef.current = editor.createDecorationsCollection(decorations);
    } else {
      cursorDecorationsRef.current.set(decorations);
    }
  }, []);

  const emitCursorUpdate = useCallback((editor, isEditingNow = false) => {
    if (!socketRef.current?.connected || !editor) return;
    const pos = editor.getPosition();
    const sel = editor.getSelection();
    if (!pos) return;
    if (cursorEmitTimerRef.current) return;
    cursorEmitTimerRef.current = setTimeout(() => {
      cursorEmitTimerRef.current = null;
      socketRef.current?.emit('cursor-update', roomId, {
        fileName: activeFilePathRef.current,
        position: { lineNumber: pos.lineNumber, column: pos.column },
        selection: sel
          ? {
              startLineNumber: sel.startLineNumber,
              startColumn: sel.startColumn,
              endLineNumber: sel.endLineNumber,
              endColumn: sel.endColumn,
            }
          : null,
        isEditing: isEditingNow,
      });
    }, 50);
  }, [roomId]);

  const syncExternalValueToMonaco = useCallback((filePath, newValue) => {
    const monaco = monacoRef.current;
    const editor = editorRef.current;
    let model = null;
    if (monaco?.editor) {
      try {
        model = monaco.editor.getModel(monaco.Uri.parse(filePath)) || null;
        if (!model) {
          const allModels = monaco.editor.getModels() || [];
          model = allModels.find(m => {
            const p = (m.uri?.path || '').replace(/^\/+/, '');
            return p === filePath.replace(/^\/+/, '');
          }) || null;
        }
      } catch { /* ignore */ }
    }
    if (!model && filePath === activeFilePathRef.current && editor) {
      model = editor.getModel();
    }
    if (!model || model.isDisposed?.()) return;
    const nextStr = newValue ?? '';
    if (model.getValue() === nextStr) return;

    isApplyingRemote.current = true;
    try {
      const isCurrentActive = editor && filePath === activeFilePathRef.current;
      const savedPos = isCurrentActive ? editor.getPosition() : null;
      const savedSel = isCurrentActive ? editor.getSelections() : null;
      model.pushEditOperations(
        savedSel || [],
        [{ range: model.getFullModelRange(), text: nextStr }],
        () => savedSel || null
      );
      if (isCurrentActive && savedPos) {
        const maxLine = model.getLineCount();
        const safeLine = Math.min(savedPos.lineNumber, maxLine);
        const safeCol = Math.min(savedPos.column, model.getLineMaxColumn(safeLine));
        requestAnimationFrame(() => {
          try { editor.setPosition({ lineNumber: safeLine, column: safeCol }); } catch { /* ignore */ }
        });
      }
    } finally {
      setTimeout(() => { isApplyingRemote.current = false; }, 30);
    }
  }, []);

  useEffect(() => {
    activeFilePathRef.current = activeFilePath;
  }, [activeFilePath]);

  useEffect(() => {
    fileTreeRef.current = fileTree;
  }, [fileTree]);

  // Reconcile server tree-init / Yjs state with Monaco models after async Monaco mount (fixes F5 revert)
  useEffect(() => {
    if (!isMonacoReady) return;
    Object.entries(fileTree).forEach(([fp, node]) => {
      if (node && node.type === 'file' && typeof node.value === 'string') {
        syncExternalValueToMonaco(fp, node.value);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMonacoReady, serverSyncTick, syncExternalValueToMonaco]);

  // Close menus on outside click & handle top-level IDE keyboard shortcuts
  useEffect(() => {
    const handleOutsideClick = () => setActiveMenu(null);
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setActiveMenu(null);
        setIsQuickOpenVisible(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setActiveMenu(null);
        setIsQuickOpenVisible(true);
        setTimeout(() => quickOpenInputRef.current?.focus(), 40);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setActiveMenu(null);
        setIsPreviewOpen(prev => !prev);
      }
    };
    window.addEventListener('click', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // ── Synchronize Live Preview Document ─────────────────────────────────────
  useEffect(() => {
    const timer = setTimeout(() => {
      const doc = buildSrcDoc(fileTree, previewFilePath, previewStorageRef.current);
      setSrcDoc(doc);
    }, 280);
    return () => clearTimeout(timer);
  }, [fileTree, previewFilePath]);

  const tabClientIdRef = useRef(Math.random().toString(36).slice(2));
  const isApplyingLocalBroadcast = useRef(false);
  const broadcastChannelRef = useRef(null);

  // Standalone persistence & same-browser multi-tab sync when deployed without a Socket.IO server
  useEffect(() => {
    if (resolveSocketEndpoint()) return;
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(`collabcode_local_room_${roomId}`);
    broadcastChannelRef.current = ch;
    ch.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.senderId === tabClientIdRef.current || !msg.tree) return;
      isApplyingLocalBroadcast.current = true;
      setFileTree(msg.tree);
      Object.entries(msg.tree).forEach(([fp, node]) => {
        if (node && node.type === 'file' && typeof node.value === 'string') {
          syncExternalValueToMonaco(fp, node.value);
        }
      });
      setTimeout(() => { isApplyingLocalBroadcast.current = false; }, 40);
    };
    return () => {
      broadcastChannelRef.current = null;
      ch.close();
    };
  }, [roomId, syncExternalValueToMonaco]);

  useEffect(() => {
    if (resolveSocketEndpoint()) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(`collabcode_local_tree_${roomId}`, JSON.stringify(fileTree));
      } catch { /* ignore */ }
      if (!isApplyingLocalBroadcast.current && broadcastChannelRef.current) {
        try {
          broadcastChannelRef.current.postMessage({ senderId: tabClientIdRef.current, tree: fileTree });
        } catch { /* ignore */ }
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [fileTree, roomId]);

  // ── Socket.io + Yjs Real-Time Synchronization (PRESERVED) ─────────────────
  useEffect(() => {
    const socketEndpoint = resolveSocketEndpoint();

    if (!socketEndpoint) return;

    const socket = io(socketEndpoint, { reconnectionAttempts: 15, timeout: 10000 });
    socketRef.current = socket;
    Object.keys(DEFAULT_TREE).forEach(p => {
      if (!yjsDocs.current.has(p)) yjsDocs.current.set(p, new Y.Doc());
    });

    socket.on('connect', () => {
      setIsConnected(true);
      const isForcedReadOnly = new URLSearchParams(window.location.search).get('readonly') === '1';
      const latestToken = isForcedReadOnly ? null : (localStorage.getItem(`collab_admin_token_${roomId}`) || adminToken);
      const storedPass = isForcedReadOnly ? null : (sessionStorage.getItem(`collab_room_pass_${roomId}`) || localStorage.getItem(`room_pass_${roomId}`) || null);
      const currentName = (sessionStorage.getItem(`collab_display_name_${roomId}`) || localStorage.getItem('collab_default_name') || '').trim();
      socket.emit('join-room', {
        roomId,
        adminToken: latestToken,
        password: storedPass,
        displayName: currentName || undefined,
        readOnly: isForcedReadOnly,
      });
      if (!isForcedReadOnly) {
        socket.emit('sync-tree-snapshot', roomId, fileTreeRef.current);
      }
    });

    socket.on('disconnect', () => setIsConnected(false));
    socket.on('connect_error', () => setIsConnected(false));

    socket.on('room-role', ({ isAdmin: f, canEdit: ce, wrongPassword, adminToken: returnedToken }) => {
      const isForcedReadOnly = new URLSearchParams(window.location.search).get('readonly') === '1';
      if (isForcedReadOnly) {
        setIsAdmin(false);
        setCanEdit(false);
        sessionStorage.removeItem(`can_edit_${roomId}`);
        return;
      }
      setIsAdmin(f);
      const isAllowed = f || Boolean(ce);
      setCanEdit(isAllowed);
      if (returnedToken) localStorage.setItem(`collab_admin_token_${roomId}`, returnedToken);
      if (isAllowed) sessionStorage.setItem(`can_edit_${roomId}`, 'true');
      else sessionStorage.removeItem(`can_edit_${roomId}`);
      if (wrongPassword) {
        addToast('Incorrect room password — joined in read-only mode.', 'error');
      }
    });

    socket.on('room-participants', ({ participants: list, onlineCount: count, attributions: attrs }) => {
      if (Array.isArray(list)) {
        setParticipants(list);
        const onlineIds = new Set(list.filter(p => p.online).map(p => p.socketId));
        let removedAny = false;
        remoteCursorsRef.current.forEach((_, sid) => {
          if (!onlineIds.has(sid)) {
            remoteCursorsRef.current.delete(sid);
            removedAny = true;
          }
        });
        if (removedAny) renderRemoteCursors();
      }
      if (typeof count === 'number') setOnlineCount(count);
      if (Array.isArray(attrs)) setAttributions(attrs);
    });

    socket.on('code-attribution', (attr) => {
      if (!attr) return;
      setAttributions(prev => [attr, ...prev.filter(a => a.id !== attr.id)].slice(0, 20));
    });

    socket.on('cursor-update', (payload) => {
      if (!payload?.socketId) return;
      remoteCursorsRef.current.set(payload.socketId, payload);
      renderRemoteCursors();
    });

    socket.on('kicked', ({ reason } = {}) => {
      addToast(reason || 'You were removed from the room by the admin.', 'error');
      sessionStorage.removeItem(`can_edit_${roomId}`);
      navigate('/');
    });

    socket.on('sync-step-1', ({ fileName, update }) => {
      if (!fileName || !update) return;
      if (!yjsDocs.current.has(fileName)) yjsDocs.current.set(fileName, new Y.Doc());
      const doc = yjsDocs.current.get(fileName);
      try {
        isApplyingRemote.current = true;
        Y.applyUpdate(doc, new Uint8Array(update));
        const newValue = doc.getText('content').toString();
        if (newValue) {
          setFileTree(prev => {
            if (!prev[fileName]) {
              const name = fileName.split('/').pop();
              return { ...prev, [fileName]: { type: 'file', name, language: inferLanguage(name), value: newValue } };
            }
            if (prev[fileName].value === newValue) return prev;
            return { ...prev, [fileName]: { ...prev[fileName], value: newValue } };
          });
          setServerSyncTick(n => n + 1);
          syncExternalValueToMonaco(fileName, newValue);
        }
      } catch (err) {
        console.error('sync-step-1 error:', err);
      } finally {
        setTimeout(() => { isApplyingRemote.current = false; }, 30);
      }
    });

    socket.on('sync-update', ({ fileName, update }) => {
      if (!fileName || !update) return;
      if (!yjsDocs.current.has(fileName)) yjsDocs.current.set(fileName, new Y.Doc());
      const doc = yjsDocs.current.get(fileName);
      try {
        isApplyingRemote.current = true;
        Y.applyUpdate(doc, new Uint8Array(update));
        const newValue = doc.getText('content').toString();
        setFileTree(prev => {
          if (!prev[fileName]) {
            const name = fileName.split('/').pop();
            return { ...prev, [fileName]: { type: 'file', name, language: inferLanguage(name), value: newValue } };
          }
          if (prev[fileName].value === newValue) return prev;
          return { ...prev, [fileName]: { ...prev[fileName], value: newValue } };
        });
        setServerSyncTick(n => n + 1);
        syncExternalValueToMonaco(fileName, newValue);
      } catch (err) {
        console.error('sync-update error:', err);
      } finally {
        setTimeout(() => { isApplyingRemote.current = false; }, 30);
      }
    });

    socket.on('tree-init', (serverTree) => {
      isApplyingRemote.current = true;
      try {
        Object.entries(serverTree).forEach(([p, n]) => {
          if (n.type === 'file' && !yjsDocs.current.has(p)) {
            yjsDocs.current.set(p, new Y.Doc());
          }
        });
        setFileTree(prev => {
          let next = { ...prev };
          for (const [p, n] of Object.entries(serverTree)) {
            if (n && n.type === 'file' && n.value === '' && prev[p]?.value && !yjsDocs.current.get(p)?.getText('content').length) {
              continue;
            }
            next = ensureParentFolders(next, p);
            next[p] = n;
          }
          return next;
        });
        setServerSyncTick(n => n + 1);
        Object.entries(serverTree).forEach(([p, n]) => {
          if (n && n.type === 'file' && typeof n.value === 'string' && n.value !== '') {
            syncExternalValueToMonaco(p, n.value);
          }
        });
      } finally {
        setTimeout(() => { isApplyingRemote.current = false; }, 30);
      }
    });

    socket.on('tree-change', ({ op, path, newPath, node, extraPaths }) => {
      if (op === 'add') {
        if (node?.type === 'file' && !yjsDocs.current.has(path)) yjsDocs.current.set(path, new Y.Doc());
        setFileTree(prev => {
          let next = ensureParentFolders({ ...prev }, path);
          next[path] = node;
          if (extraPaths && typeof extraPaths === 'object') {
            Object.entries(extraPaths).forEach(([ep, en]) => {
              next = ensureParentFolders(next, ep);
              next[ep] = en;
              if (en?.type === 'file' && !yjsDocs.current.has(ep)) yjsDocs.current.set(ep, new Y.Doc());
            });
          }
          return next;
        });
      } else if (op === 'delete') {
        setFileTree(prev => {
          const next = { ...prev };
          Object.keys(next).forEach(k => {
            if (k === path || k.startsWith(path + '/')) {
              delete next[k];
              if (yjsDocs.current.has(k)) {
                try { yjsDocs.current.get(k).destroy(); } catch { /* ignore */ }
                yjsDocs.current.delete(k);
              }
            }
          });
          return next;
        });
        setOpenTabs(prev => prev.filter(p => p !== path && !p.startsWith(path + '/')));
      } else if ((op === 'rename' || op === 'move') && newPath) {
        setFileTree(prev => {
          let next = ensureParentFolders({ ...prev }, newPath);
          Object.keys(prev).forEach(oldKey => {
            if (oldKey === path || oldKey.startsWith(path + '/')) {
              const suffix = oldKey.slice(path.length);
              const destKey = newPath + suffix;
              next[destKey] = { ...prev[oldKey], name: destKey.split('/').pop() };
              delete next[oldKey];
              if (yjsDocs.current.has(oldKey)) {
                const doc = yjsDocs.current.get(oldKey);
                yjsDocs.current.delete(oldKey);
                yjsDocs.current.set(destKey, doc);
              }
            }
          });
          return next;
        });
        setOpenTabs(prev => prev.map(p => (p === path || p.startsWith(path + '/')) ? newPath + p.slice(path.length) : p));
        setActiveFilePath(prev => (prev === path || prev.startsWith(path + '/')) ? newPath + prev.slice(path.length) : prev);
      }
    });

    socket.on('edit-request', req => setIncomingRequests(p => [...p, req]));
    socket.on('edit-granted', () => {
      setCanEdit(true);
      sessionStorage.setItem(`can_edit_${roomId}`, 'true');
      addToast('Write access granted.', 'success');
    });
    socket.on('edit-denied', () => {
      addToast('Request denied by admin.', 'error');
    });

    const docs = yjsDocs.current;
    return () => {
      socket.disconnect();
      docs.forEach(doc => { try { doc.destroy(); } catch { /* ignore */ } });
    };
  }, [roomId, addToast]);

  const activeSyncKey = activeFilePath;

  useEffect(() => {
    if (!yjsDocs.current.has(activeSyncKey)) yjsDocs.current.set(activeSyncKey, new Y.Doc());
    const doc = yjsDocs.current.get(activeSyncKey);
    const onUpdate = update => {
      if (socketRef.current?.connected && !isApplyingRemote.current) {
        socketRef.current.emit('sync-update', roomId, { fileName: activeSyncKey, update: Array.from(update) });
      }
    };
    doc.on('update', onUpdate);
    return () => doc.off('update', onUpdate);
  }, [activeSyncKey, roomId]);

  const applyTextDiff = useCallback((yText, newStr) => {
    const oldStr = yText.toString();
    if (oldStr === newStr) return;
    let start = 0;
    while (start < oldStr.length && start < newStr.length && oldStr[start] === newStr[start]) start++;
    let oldEnd = oldStr.length;
    let newEnd = newStr.length;
    while (oldEnd > start && newEnd > start && oldStr[oldEnd - 1] === newStr[newEnd - 1]) { oldEnd--; newEnd--; }

    yText.doc.transact(() => {
      const deleteCount = oldEnd - start;
      if (deleteCount > 0) yText.delete(start, deleteCount);
      const insertStr = newStr.slice(start, newEnd);
      if (insertStr.length > 0) yText.insert(start, insertStr);
    });
  }, []);

  const handleEditorChange = useCallback(val => {
    if (isApplyingRemote.current) return;
    const newVal = val ?? '';
    setFileTree(prev => ({
      ...prev,
      [activeFilePath]: {
        ...(prev[activeFilePath] || { type: 'file', name: activeFilePath, language: inferLanguage(activeFilePath) }),
        value: newVal,
      },
    }));
    setDirtyFiles(prev => new Set(prev).add(activeFilePath));
    const doc = yjsDocs.current.get(activeFilePath);
    if (doc) applyTextDiff(doc.getText('content'), newVal);

    if (socketRef.current?.connected) {
      socketRef.current.emit('update-participant', roomId, { activeFile: activeFilePath, isEditing: true });
      emitCursorUpdate(editorRef.current, true);
      if (editingStopTimerRef.current) clearTimeout(editingStopTimerRef.current);
      editingStopTimerRef.current = setTimeout(() => {
        socketRef.current?.emit('update-participant', roomId, { isEditing: false });
      }, 1500);
    }
  }, [activeFilePath, applyTextDiff, roomId, emitCursorUpdate]);

  const openFileInTab = useCallback(path => {
    setActiveFilePath(path);
    activeFilePathRef.current = path;
    if (path.endsWith('.html')) setPreviewFilePath(path);
    setOpenTabs(prev => prev.includes(path) ? prev : [...prev, path]);
    setWorkspaceMode('code');
    if (socketRef.current?.connected) {
      socketRef.current.emit('update-participant', roomId, { activeFile: path });
    }
    requestAnimationFrame(() => renderRemoteCursors());
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setIsSidebarCollapsed(true);
    }
  }, [roomId, renderRemoteCursors]);

  const closeTab = useCallback((path, e) => {
    e?.stopPropagation();
    setOpenTabs(prev => {
      const filtered = prev.filter(p => p !== path);
      if (activeFilePath === path) setActiveFilePath(filtered[filtered.length - 1] || 'index.html');
      return filtered;
    });
  }, [activeFilePath]);

  // ── Synchronized File & Folder Operations ─────────────────────────────────
  const createTreeItem = useCallback((rawName, parent = '', type = 'file') => {
    if (!canEdit) {
      addToast('Read-only mode: cannot create files or folders.', 'error');
      return;
    }
    const cleanInput = rawName.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleanInput || cleanInput.includes('..')) return;
    const cleanParent = (parent || '').replace(/^\/+|\/+$/g, '');
    const fullPath = cleanParent ? `${cleanParent}/${cleanInput}` : cleanInput;
    const baseName = fullPath.split('/').pop();
    const isFolder = type === 'folder';
    const node = {
      type: isFolder ? 'folder' : 'file',
      name: baseName,
      language: isFolder ? 'plaintext' : inferLanguage(baseName),
      value: '',
    };

    setFileTree(prev => {
      let next = ensureParentFolders({ ...prev }, fullPath);
      if (!next[fullPath]) next[fullPath] = node;
      fileTreeRef.current = next;
      return next;
    });

    if (isFolder) {
      setExpandedFolders(prev => {
        const n = new Set(prev);
        if (cleanParent) n.add(cleanParent);
        n.add(fullPath);
        return n;
      });
    } else {
      if (!yjsDocs.current.has(fullPath)) yjsDocs.current.set(fullPath, new Y.Doc());
      if (cleanParent) {
        setExpandedFolders(prev => new Set(prev).add(cleanParent));
      }
      openFileInTab(fullPath);
    }

    if (socketRef.current?.connected) {
      socketRef.current.emit('tree-change', roomId, { op: 'add', path: fullPath, node });
    }
  }, [canEdit, roomId, addToast, openFileInTab]);

  const deleteTreeItem = useCallback((targetPath) => {
    if (!canEdit) {
      addToast('Read-only mode: cannot delete files or folders.', 'error');
      return;
    }
    setFileTree(prev => {
      const next = { ...prev };
      Object.keys(next).forEach(k => {
        if (k === targetPath || k.startsWith(targetPath + '/')) {
          delete next[k];
          if (yjsDocs.current.has(k)) {
            try { yjsDocs.current.get(k).destroy(); } catch { /* ignore */ }
            yjsDocs.current.delete(k);
          }
        }
      });
      fileTreeRef.current = next;
      return next;
    });
    setOpenTabs(prev => {
      const remaining = prev.filter(p => p !== targetPath && !p.startsWith(targetPath + '/'));
      if (activeFilePathRef.current === targetPath || activeFilePathRef.current.startsWith(targetPath + '/')) {
        setActiveFilePath(remaining[remaining.length - 1] || 'index.html');
      }
      return remaining;
    });
    if (socketRef.current?.connected) {
      socketRef.current.emit('tree-change', roomId, { op: 'delete', path: targetPath });
    }
  }, [canEdit, roomId, addToast]);

  const renameTreeItem = useCallback((oldPath, rawNewName) => {
    setRenamingItem(null);
    if (!canEdit) {
      addToast('Read-only mode: cannot rename items.', 'error');
      return;
    }
    const cleanName = (rawNewName || '').trim().replace(/[\\/]/g, '');
    if (!cleanName || cleanName.includes('..')) return;
    const parts = oldPath.split('/');
    parts[parts.length - 1] = cleanName;
    const newPath = parts.join('/');
    if (newPath === oldPath || fileTreeRef.current[newPath]) return;

    setFileTree(prev => {
      let next = ensureParentFolders({ ...prev }, newPath);
      Object.keys(prev).forEach(oldKey => {
        if (oldKey === oldPath || oldKey.startsWith(oldPath + '/')) {
          const suffix = oldKey.slice(oldPath.length);
          const destKey = newPath + suffix;
          next[destKey] = { ...prev[oldKey], name: destKey.split('/').pop() };
          delete next[oldKey];
          if (yjsDocs.current.has(oldKey)) {
            const doc = yjsDocs.current.get(oldKey);
            yjsDocs.current.delete(oldKey);
            yjsDocs.current.set(destKey, doc);
          }
        }
      });
      fileTreeRef.current = next;
      return next;
    });
    setOpenTabs(prev => prev.map(p => (p === oldPath || p.startsWith(oldPath + '/')) ? newPath + p.slice(oldPath.length) : p));
    setActiveFilePath(prev => (prev === oldPath || prev.startsWith(oldPath + '/')) ? newPath + prev.slice(oldPath.length) : prev);
    if (socketRef.current?.connected) {
      socketRef.current.emit('tree-change', roomId, { op: 'rename', path: oldPath, newPath });
    }
  }, [canEdit, roomId, addToast]);

  const moveTreeItem = useCallback((oldPath, targetFolderRaw) => {
    setMovingItem(null);
    if (!canEdit) {
      addToast('Read-only mode: cannot move items.', 'error');
      return;
    }
    const cleanDestFolder = (targetFolderRaw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (cleanDestFolder.includes('..')) return;
    const baseName = oldPath.split('/').pop();
    const newPath = cleanDestFolder ? `${cleanDestFolder}/${baseName}` : baseName;
    if (newPath === oldPath || newPath.startsWith(oldPath + '/') || fileTreeRef.current[newPath]) return;

    setFileTree(prev => {
      let next = ensureParentFolders({ ...prev }, newPath);
      Object.keys(prev).forEach(oldKey => {
        if (oldKey === oldPath || oldKey.startsWith(oldPath + '/')) {
          const suffix = oldKey.slice(oldPath.length);
          const destKey = newPath + suffix;
          next[destKey] = { ...prev[oldKey], name: destKey.split('/').pop() };
          delete next[oldKey];
          if (yjsDocs.current.has(oldKey)) {
            const doc = yjsDocs.current.get(oldKey);
            yjsDocs.current.delete(oldKey);
            yjsDocs.current.set(destKey, doc);
          }
        }
      });
      fileTreeRef.current = next;
      return next;
    });
    if (cleanDestFolder) {
      setExpandedFolders(prev => new Set(prev).add(cleanDestFolder));
    }
    setOpenTabs(prev => prev.map(p => (p === oldPath || p.startsWith(oldPath + '/')) ? newPath + p.slice(oldPath.length) : p));
    setActiveFilePath(prev => (prev === oldPath || prev.startsWith(oldPath + '/')) ? newPath + prev.slice(oldPath.length) : prev);
    if (socketRef.current?.connected) {
      socketRef.current.emit('tree-change', roomId, { op: 'move', path: oldPath, newPath });
    }
  }, [canEdit, roomId, addToast]);

  // ── AI Proposal Approval & Rejection Handlers (Phase 2) ───────────────────
  const handleApproveProposal = useCallback(async (proposal) => {
    if (!proposal || !proposal.proposalId) return { success: false, error: 'Invalid proposal' };

    try {
      const rawBackend = import.meta.env.VITE_BACKEND_URL;
      const configuredBackend = typeof rawBackend === 'string' && rawBackend.trim() ? rawBackend.trim().replace(/\/+$/, '') : null;
      const candidates = ['/api/ai/proposal/apply', '/api/ai/proposal'];
      if (configuredBackend) {
        candidates.push(`${configuredBackend}/api/ai/proposal/apply`);
      }
      candidates.push('http://127.0.0.1:3001/api/ai/proposal/apply');

      let response = null;
      for (const url of candidates) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'apply',
              proposalId: proposal.proposalId,
              proposal,
              fileTree,
            }),
          });
          if (res.ok) {
            response = await res.json();
            break;
          } else if (res.status === 409 || res.status === 400) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `Server rejected approval with HTTP ${res.status}`);
          }
        } catch (e) {
          if (e.message && (e.message.includes('Concurrent modification') || e.message.includes('Server rejected'))) {
            throw e;
          }
        }
      }

      const appliedChanges = response?.appliedChanges || proposal.changes.map(c => ({
        path: c.path,
        action: c.action,
        content: c.proposedContent,
        language: c.language,
      }));

      const newlyCreatedPaths = [];

      // 1. Update fileTree state (ensuring nested parent folders exist)
      setFileTree(prev => {
        let nextTree = { ...prev };
        for (const change of appliedChanges) {
          const filePath = change.path;
          const isNew = !prev[filePath];
          if (isNew) newlyCreatedPaths.push(filePath);
          nextTree = ensureParentFolders(nextTree, filePath);

          nextTree[filePath] = {
            type: 'file',
            name: filePath.split('/').pop(),
            language: change.language || inferLanguage(filePath),
            value: change.content,
          };
        }
        fileTreeRef.current = nextTree;
        return nextTree;
      });

      // 2. Synchronize Yjs docs and broadcast changes via Socket.io
      for (const change of appliedChanges) {
        const filePath = change.path;
        const content = change.content;

        let doc = yjsDocs.current.get(filePath);
        if (!doc) {
          doc = new Y.Doc();
          yjsDocs.current.set(filePath, doc);
        }
        const beforeVector = Y.encodeStateVector(doc);
        applyTextDiff(doc.getText('content'), content);
        const deltaUpdate = Y.encodeStateAsUpdate(doc, beforeVector);
        syncExternalValueToMonaco(filePath, content);

        if (socketRef.current?.connected) {
          if (filePath !== activeFilePathRef.current && deltaUpdate.length > 0) {
            socketRef.current.emit('sync-update', roomId, { fileName: filePath, update: Array.from(deltaUpdate) });
          }
          socketRef.current.emit('tree-change', roomId, {
            op: 'add',
            path: filePath,
            node: {
              type: 'file',
              name: filePath.split('/').pop(),
              language: change.language || inferLanguage(filePath),
              value: content,
            },
          });
        }
        syncExternalValueToMonaco(filePath, content);
      }

      // 3. Open modified/created files in tabs
      for (const p of newlyCreatedPaths) {
        setOpenTabs(tabs => tabs.includes(p) ? tabs : [...tabs, p]);
      }
      if (appliedChanges.length > 0) {
        const firstPath = appliedChanges[0].path;
        setActiveFilePath(firstPath);
        setOpenTabs(tabs => tabs.includes(firstPath) ? tabs : [...tabs, firstPath]);
        if (firstPath.endsWith('.html')) setPreviewFilePath(firstPath);
      }

      // 4. Update message status in aiMessages
      setAiMessages(prev => prev.map(m => {
        if (m.proposal && m.proposal.proposalId === proposal.proposalId) {
          return {
            ...m,
            proposal: { ...m.proposal, status: 'applied' },
          };
        }
        return m;
      }));

      addToast(`Applied changes to ${appliedChanges.length} file(s) successfully!`, 'success');
      return { success: true };
    } catch (err) {
      console.error('[AI Proposal] Approval error:', err);
      addToast(`Approval failed: ${err.message}`, 'error');
      throw err;
    }
  }, [fileTree, applyTextDiff, addToast]);

  const handleRejectProposal = useCallback(async (proposal) => {
    if (!proposal || !proposal.proposalId) return { success: false };

    try {
      const rawBackend = import.meta.env.VITE_BACKEND_URL;
      const configuredBackend = typeof rawBackend === 'string' && rawBackend.trim() ? rawBackend.trim().replace(/\/+$/, '') : null;
      const candidates = ['/api/ai/proposal/reject', '/api/ai/proposal'];
      if (configuredBackend) {
        candidates.push(`${configuredBackend}/api/ai/proposal/reject`);
      }
      candidates.push('http://127.0.0.1:3001/api/ai/proposal/reject');

      for (const url of candidates) {
        try {
          await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'reject', proposalId: proposal.proposalId }),
          });
          break;
        } catch {}
      }

      setAiMessages(prev => prev.map(m => {
        if (m.proposal && m.proposal.proposalId === proposal.proposalId) {
          return {
            ...m,
            proposal: { ...m.proposal, status: 'rejected' },
          };
        }
        return m;
      }));

      addToast('Proposed changes rejected. Files left untouched.', 'info');
      return { success: true };
    } catch (err) {
      console.error('[AI Proposal] Reject error:', err);
    }
  }, [addToast]);

  // ── Secure Iframe Communication & Runtime Browser Testing (Phase 5) ────────
  useEffect(() => {
    const handleWindowMessage = (event) => {
      // 1. Security Check: Validate event.source matches the active preview iframe to block spoofing
      if (!previewIframeRef.current || event.source !== previewIframeRef.current.contentWindow) {
        return;
      }

      const data = event.data;
      if (!data || typeof data !== 'object') return;

      // Handle console logs from preview
      if (data.type === 'collabcode-console') {
        setRuntimeConsoleLogs(prev => [
          ...prev.slice(-49),
          { level: data.level, messages: data.messages, timestamp: data.timestamp || new Date().toLocaleTimeString() }
        ]);
        return;
      }

      // Handle isolated preview localStorage persistence (room-scoped, without allow-same-origin)
      if (data.type === 'collabcode-preview-storage') {
        const nextStore = { ...(previewStorageRef.current || {}) };
        if (data.action === 'clear') {
          Object.keys(nextStore).forEach(k => delete nextStore[k]);
        } else if (typeof data.key === 'string' && data.key && data.key !== '__proto__' && data.key !== 'constructor' && data.key !== 'prototype') {
          if (data.action === 'remove') {
            delete nextStore[data.key];
          } else if (data.action === 'set' && typeof data.value === 'string') {
            if (Object.keys(nextStore).length < 50 || Object.prototype.hasOwnProperty.call(nextStore, data.key)) {
              nextStore[data.key] = data.value.slice(0, 4096);
            }
          }
        }
        previewStorageRef.current = nextStore;
        try {
          localStorage.setItem(previewStorageKey, JSON.stringify(nextStore));
        } catch { /* ignore quota */ }
        return;
      }

      // Handle runtime test results with requestId validation
      if (data.type === 'collabcode-runtime-test-results') {
        const { requestId, results, consoleLogs, error } = data;
        if (!requestId) return;

        const pending = pendingRuntimeTestRequests.current.get(requestId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingRuntimeTestRequests.current.delete(requestId);
          if (error) {
            pending.reject(new Error(error));
          } else {
            pending.resolve({
              results: Array.isArray(results) ? results : [],
              consoleLogs: Array.isArray(consoleLogs) ? consoleLogs : [],
            });
          }
        }
      }
    };

    window.addEventListener('message', handleWindowMessage);
    return () => window.removeEventListener('message', handleWindowMessage);
  }, [previewStorageKey]);

  const handleRunRuntimeTests = useCallback(async (testCases) => {
    if (!isPreviewOpen) {
      setIsPreviewOpen(true);
      await new Promise(r => setTimeout(r, 120));
    }

    if (!previewIframeRef.current?.contentWindow) {
      throw new Error('Live Preview window is not yet ready. Please ensure the Live Preview pane is open.');
    }

    const requestId = `test-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRuntimeTestRequests.current.delete(requestId);
        reject(new Error('Runtime browser testing timed out after 8 seconds.'));
      }, 8000);

      pendingRuntimeTestRequests.current.set(requestId, { resolve, reject, timer });

      try {
        previewIframeRef.current.contentWindow.postMessage({
          type: 'collabcode-execute-runtime-tests',
          requestId,
          testCases: Array.isArray(testCases) ? testCases : [],
        }, '*');
      } catch (err) {
        clearTimeout(timer);
        pendingRuntimeTestRequests.current.delete(requestId);
        reject(new Error(`Failed to dispatch tests to Live Preview: ${err.message}`));
      }
    });
  }, [isPreviewOpen]);

  // ── Drag & Resize Handlers ────────────────────────────────────────────────
  const onSidebarResizeStart = useCallback(e => {
    e.preventDefault();
    isResizingSidebar.current = true;
    const onMove = ev => {
      if (!isResizingSidebar.current) return;
      setSidebarWidth(Math.max(160, Math.min(480, ev.clientX - 44)));
    };
    const onUp = () => {
      isResizingSidebar.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      editorRef.current?.layout();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  const onSplitDragStart = useCallback(e => {
    e.preventDefault();
    isDraggingSplit.current = true;
    const onMove = ev => {
      if (!isDraggingSplit.current) return;
      const editorAreaStart = isSidebarCollapsed ? 44 : 44 + sidebarWidth;
      const totalWidth = window.innerWidth - editorAreaStart;
      const relativeX = ev.clientX - editorAreaStart;
      const pct = Math.max(25, Math.min(75, (relativeX / totalWidth) * 100));
      setSplitPct(pct);
    };
    const onUp = () => {
      isDraggingSplit.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      editorRef.current?.layout();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [isSidebarCollapsed, sidebarWidth]);

  // Relayout editor when returning to code mode or toggling preview
  useEffect(() => {
    if (workspaceMode === 'code') {
      const t = setTimeout(() => {
        editorRef.current?.layout();
      }, 60);
      return () => clearTimeout(t);
    }
  }, [workspaceMode, isPreviewOpen, splitPct]);

  const activeLanguage = inferLanguage(activeFilePath);

  const runEditorAction = useCallback((actionId, selectAll = false) => {
    setWorkspaceMode('code');
    setTimeout(() => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      if (selectAll) {
        const model = editor.getModel();
        if (model) editor.setSelection(model.getFullModelRange());
        return;
      }
      editor.trigger('menu', actionId, null);
    }, 40);
  }, []);

  const topMenus = {
    File: [
      {
        label: 'New File...',
        shortcut: 'File',
        onClick: () => {
          setWorkspaceMode('code');
          setIsSidebarCollapsed(false);
          setActiveActivityTab('explorer');
          setNewItem({ visible: true, parent: '', type: 'file', name: '' });
        },
      },
      {
        label: 'New Folder...',
        shortcut: 'Folder',
        onClick: () => {
          setWorkspaceMode('code');
          setIsSidebarCollapsed(false);
          setActiveActivityTab('explorer');
          setNewItem({ visible: true, parent: '', type: 'folder', name: '' });
        },
      },
      { separator: true },
      {
        label: 'Quick Open...',
        shortcut: 'Ctrl+P',
        onClick: () => {
          setIsQuickOpenVisible(true);
          setTimeout(() => quickOpenInputRef.current?.focus(), 40);
        },
      },
      {
        label: 'Copy Room ID',
        shortcut: 'Copy',
        onClick: async () => {
          try { await navigator.clipboard.writeText(roomId); } catch { /* ignore */ }
          setCopied(true);
          addToast(`Copied Room ID: ${roomId}`, 'success');
          setTimeout(() => setCopied(false), 2000);
        },
      },
    ],
    Edit: [
      { label: 'Undo', shortcut: 'Ctrl+Z', onClick: () => runEditorAction('undo') },
      { label: 'Redo', shortcut: 'Ctrl+Y', onClick: () => runEditorAction('redo') },
      { separator: true },
      { label: 'Find in File', shortcut: 'Ctrl+F', onClick: () => runEditorAction('actions.find') },
      {
        label: 'Find in Workspace',
        shortcut: 'Search',
        onClick: () => {
          setWorkspaceMode('code');
          setIsSidebarCollapsed(false);
          setActiveActivityTab('search');
        },
      },
      { label: 'Toggle Comment', shortcut: 'Ctrl+/', onClick: () => runEditorAction('editor.action.commentLine') },
    ],
    Selection: [
      { label: 'Select All', shortcut: 'Ctrl+A', onClick: () => runEditorAction(null, true) },
      { label: 'Expand Line Selection', shortcut: 'Ctrl+L', onClick: () => runEditorAction('expandLineSelection') },
      { label: 'Add Next Occurrence', shortcut: 'Ctrl+D', onClick: () => runEditorAction('editor.action.addSelectionToNextFindMatch') },
      { separator: true },
      { label: 'Format Document', shortcut: 'Shift+Alt+F', onClick: () => runEditorAction('editor.action.formatDocument') },
    ],
    View: [
      {
        label: 'File Explorer',
        shortcut: 'Panel',
        onClick: () => {
          setWorkspaceMode('code');
          setActiveActivityTab('explorer');
          setIsSidebarCollapsed(prev => activeActivityTab === 'explorer' ? !prev : false);
        },
      },
      {
        label: 'Workspace Search',
        shortcut: 'Search',
        onClick: () => {
          setWorkspaceMode('code');
          setActiveActivityTab('search');
          setIsSidebarCollapsed(false);
        },
      },
      {
        label: 'Collaborators',
        shortcut: 'Users',
        onClick: () => {
          setWorkspaceMode('code');
          setActiveActivityTab('collab');
          setIsSidebarCollapsed(false);
        },
      },
      { separator: true },
      {
        label: 'Code Workspace',
        shortcut: 'Editor',
        onClick: () => {
          setWorkspaceMode('code');
          setTimeout(() => editorRef.current?.layout(), 50);
        },
      },
      {
        label: 'AI Chat Workspace',
        shortcut: 'AI',
        onClick: () => {
          setWorkspaceMode('ai');
          setIsPreviewOpen(false);
        },
      },
    ],
    Preview: [
      {
        label: isPreviewOpen ? 'Close Live Preview' : 'Open Live Preview',
        shortcut: 'Alt+P',
        onClick: () => {
          setWorkspaceMode('code');
          setIsPreviewOpen(prev => !prev);
          setTimeout(() => editorRef.current?.layout(), 50);
        },
      },
      {
        label: 'Reload Preview',
        shortcut: 'Refresh',
        onClick: () => {
          setWorkspaceMode('code');
          setIsPreviewOpen(true);
          setSrcDoc(buildSrcDoc(fileTreeRef.current, previewFilePath, previewStorageRef.current));
          setPreviewKey(k => k + 1);
        },
      },
      { separator: true },
      {
        label: 'Quick Open...',
        shortcut: 'Ctrl+P',
        onClick: () => {
          setIsQuickOpenVisible(true);
          setTimeout(() => quickOpenInputRef.current?.focus(), 40);
        },
      },
    ],
  };

  // ══════════════════════════════════════════════════════════════════════════
  // ── RENDER COLLABCODE FRONTEND WEB IDE ────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════
  return (
    <div className="cc-ide-root">
      {/* ── 1. Top Navigation Bar ───────────────────────────────────────────── */}
      <header className="cc-top-nav">
        {/* Brand & Main Menus */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {/* Mobile Drawer Menu Toggle (visible only on mobile/tablet) */}
          <button
            className="cc-mobile-menu-btn"
            onClick={() => {
              setWorkspaceMode('code');
              setActiveActivityTab('explorer');
              setIsSidebarCollapsed(!isSidebarCollapsed);
            }}
            title={isSidebarCollapsed ? "Open File Explorer" : "Close File Explorer"}
            aria-label="Toggle file explorer drawer"
          >
            <Menu size={18} />
          </button>

          <Link to="/" className="cc-nav-brand">
            <div className="cc-brand-badge">
              <Code2 size={14} />
            </div>
            <span className="cc-brand-name">CollabCode</span>
          </Link>

          {/* Menus (Desktop only) */}
          <nav className="cc-nav-menus" aria-label="Editor menus">
            {Object.keys(topMenus).map(menu => {
              const isOpen = activeMenu === menu;
              return (
                <div key={menu} className="cc-menu-anchor" onClick={e => e.stopPropagation()}>
                  <button
                    type="button"
                    className={`cc-menu-btn ${isOpen ? 'active' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    onClick={() => setActiveMenu(isOpen ? null : menu)}
                  >
                    {menu}
                  </button>
                  {isOpen && (
                    <div className="cc-menu-dropdown" role="menu" aria-label={`${menu} menu`}>
                      {topMenus[menu].map((item, idx) =>
                        item.separator ? (
                          <div key={`sep-${idx}`} className="cc-menu-sep" role="separator" />
                        ) : (
                          <button
                            key={item.label}
                            type="button"
                            role="menuitem"
                            className="cc-menu-item"
                            onClick={() => {
                              setActiveMenu(null);
                              item.onClick();
                            }}
                          >
                            <span className="cc-menu-label">{item.label}</span>
                            {item.shortcut && <span className="cc-menu-shortcut">{item.shortcut}</span>}
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Center Quick Search Capsule (Desktop) */}
        <div
          className="cc-nav-search"
          onClick={() => { setIsQuickOpenVisible(true); setTimeout(() => quickOpenInputRef.current?.focus(), 40); }}
        >
          <Search size={13} />
          <span>Quick Open files (HTML, CSS, JS)...</span>
          <kbd>Ctrl P</kbd>
        </div>

        {/* Right Actions & Preview Toggle */}
        <div className="cc-nav-actions">
          {/* Mobile Quick Search Button (Tablet & Mobile) */}
          <button
            className="cc-mobile-search-btn"
            onClick={() => { setIsQuickOpenVisible(true); setTimeout(() => quickOpenInputRef.current?.focus(), 40); }}
            title="Search Workspace Files"
            aria-label="Quick open files"
          >
            <Search size={15} />
          </button>

          {/* Workspace Switcher (Code vs AI Chat) */}
          <div className="cc-mode-pill-group">
            <button
              className={`cc-mode-pill ${workspaceMode === 'code' ? 'active' : ''}`}
              onClick={() => {
                setWorkspaceMode('code');
                setIsPreviewOpen(false);
                setTimeout(() => editorRef.current?.layout(), 50);
              }}
              title="Code Editor Workspace"
            >
              <Code2 size={12} />
              <span>Code</span>
            </button>
            <button
              className={`cc-mode-pill ${workspaceMode === 'ai' ? 'active ai' : ''}`}
              onClick={() => {
                setWorkspaceMode('ai');
                setIsPreviewOpen(false);
              }}
              title="CollabCode AI Coding Chatbot"
            >
              <Terminal size={12} strokeWidth={1.5} />
              <span>AI Chat</span>
            </button>
          </div>

          {/* Dedicated Single Toggle Preview Button */}
          <button
            className={`cc-preview-btn ${isPreviewOpen ? 'active' : ''}`}
            onClick={() => {
              setIsPreviewOpen(prev => !prev);
              setTimeout(() => editorRef.current?.layout(), 50);
            }}
            title={isPreviewOpen ? 'Hide Live Preview' : 'Open Live Preview'}
          >
            <Globe size={13} />
            <span className="cc-preview-btn-text">Preview</span>
            {isPreviewOpen && <span className="cc-preview-active-indicator" />}
          </button>

          {/* Room ID Collaboration Badge */}
          <div
            className="cc-room-badge"
            title="Click to copy Room ID"
            onClick={async () => {
              await navigator.clipboard.writeText(roomId);
              setCopied(true);
              addToast(`Copied Room ID: ${roomId}`, 'success');
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            <span className="dot" />
            <span className="cc-room-label" style={{ color: 'var(--cc-text-muted)' }}>Room</span>
            <span className="cc-room-code">{roomId}</span>
            {copied ? <Check size={12} color="#10b981" /> : <Copy size={12} color="#9fa6b2" />}
          </div>
        </div>
      </header>

      {/* ── TOAST LAYER ──────────────────────────────────────────────────────── */}
      <div style={{ position: 'fixed', bottom: 30, right: 20, zIndex: 9999, display: 'flex', flexDirection: 'column', gap: 8, pointerEvents: 'none' }}>
        <AnimatePresence>
          {toasts.map(t => <Toast key={t.id} t={t} />)}
        </AnimatePresence>
        <AnimatePresence>
          {incomingRequests.slice(0, 1).map(req => (
            <div key={req.requesterSocketId} style={{ pointerEvents: 'auto' }}>
              <EditRequestPopup
                req={req}
                onApprove={() => socketRef.current?.emit('grant-edit', { requesterSocketId: req.requesterSocketId, roomId })}
                onDeny={() => socketRef.current?.emit('deny-edit', { requesterSocketId: req.requesterSocketId, roomId })}
              />
            </div>
          ))}
        </AnimatePresence>
      </div>

      {/* ── QUICK OPEN MODAL ─────────────────────────────────────────────────── */}
      {isQuickOpenVisible && (
        <div className="quick-open-overlay" onClick={() => setIsQuickOpenVisible(false)}>
          <div className="quick-open-dialog" onClick={e => e.stopPropagation()}>
            <input
              ref={quickOpenInputRef}
              className="quick-open-input"
              value={quickOpenFilter}
              onChange={e => setQuickOpenFilter(e.target.value)}
              placeholder="Search file by name..."
              autoFocus
            />
            <div className="quick-open-results">
              {openTabs
                .filter(name => name.toLowerCase().includes(quickOpenFilter.toLowerCase()))
                .map(name => (
                  <div key={name} className="quick-open-result" onClick={() => { openFileInTab(name); setIsQuickOpenVisible(false); }}>
                    <FileIcon name={name} size={14} />
                    <span>{name}</span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* ── 2. IDE BODY (Activity Bar + Sidebar + Main Workspace) ───────────── */}
      <div className="cc-ide-body">
        {/* Activity Bar */}
        <aside className="cc-activity-bar">
          <button
            className={`cc-act-btn ${workspaceMode === 'code' && activeActivityTab === 'explorer' && !isSidebarCollapsed ? 'active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              if (activeActivityTab === 'explorer') setIsSidebarCollapsed(!isSidebarCollapsed);
              else { setActiveActivityTab('explorer'); setIsSidebarCollapsed(false); }
            }}
            title="Files Explorer"
          >
            <Files size={18} />
          </button>

          <button
            className={`cc-act-btn ${workspaceMode === 'code' && activeActivityTab === 'search' && !isSidebarCollapsed ? 'active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              if (activeActivityTab === 'search') setIsSidebarCollapsed(!isSidebarCollapsed);
              else { setActiveActivityTab('search'); setIsSidebarCollapsed(false); }
            }}
            title="Search Workspace"
          >
            <Search size={18} />
          </button>

          <button
            className={`cc-act-btn ${workspaceMode === 'code' && activeActivityTab === 'collab' && !isSidebarCollapsed ? 'active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              if (activeActivityTab === 'collab') setIsSidebarCollapsed(!isSidebarCollapsed);
              else { setActiveActivityTab('collab'); setIsSidebarCollapsed(false); }
            }}
            title={`Collaborators (${onlineCount} online)`}
            style={{ position: 'relative' }}
          >
            <Users size={18} />
            {onlineCount > 1 && (
              <span className="cc-act-badge">{onlineCount}</span>
            )}
          </button>

          <button
            className={`cc-act-btn ${workspaceMode === 'ai' ? 'active ai-active' : ''}`}
            onClick={() => {
              setWorkspaceMode(prev => prev === 'ai' ? 'code' : 'ai');
            }}
            title="CollabCode AI Coding Assistant"
          >
            <Terminal size={18} strokeWidth={1.5} />
          </button>

          <div className="cc-act-spacer" />

          <button className="cc-act-btn" title="Settings">
            <Settings size={18} />
          </button>
        </aside>

        {/* Mobile Backdrop Overlay for slide-out drawer */}
        {isMobile && !isSidebarCollapsed && (
          <div
            className="cc-sidebar-backdrop"
            onClick={() => setIsSidebarCollapsed(true)}
            aria-label="Close sidebar drawer"
          />
        )}

        {/* Sidebar (Explorer / Search / Collab) */}
        <aside
          className={`cc-sidebar ${isSidebarCollapsed ? 'collapsed' : ''} ${isMobile ? 'mobile-drawer' : ''}`}
          style={isMobile ? undefined : { width: isSidebarCollapsed ? 0 : sidebarWidth }}
        >
          {!isSidebarCollapsed && !isMobile && (
            <div className="resize-handle-h" onMouseDown={onSidebarResizeStart} />
          )}

          {activeActivityTab === 'explorer' && (
            <>
              <div className="cc-sidebar-header">
                <span className="cc-sidebar-title">Explorer</span>
                <div className="cc-sidebar-tools">
                  <button className="cc-tool-btn" onClick={() => setNewItem({ visible: true, parent: '', type: 'file', name: '' })} title="New File">
                    <FilePlus size={13} />
                  </button>
                  <button className="cc-tool-btn" onClick={() => setNewItem({ visible: true, parent: '', type: 'folder', name: '' })} title="New Folder">
                    <FolderPlus size={13} />
                  </button>
                  {isMobile && (
                    <button
                      className="cc-tool-btn"
                      onClick={() => setIsSidebarCollapsed(true)}
                      title="Close Drawer"
                      style={{ marginLeft: 4 }}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>

              {newItem.visible && (
                <div className="new-item-row-light">
                  {newItem.type === 'folder' ? <FolderPlus size={12} color="#818cf8" /> : <FileText size={12} color="#6366f1" />}
                  <input
                    ref={newItemRef}
                    value={newItem.name}
                    onChange={e => setNewItem(p => ({ ...p, name: e.target.value }))}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        const name = newItem.name.trim();
                        if (name) {
                          createTreeItem(name, newItem.parent, newItem.type);
                        }
                        setNewItem({ visible: false, parent: '', type: 'file', name: '' });
                      }
                      if (e.key === 'Escape') setNewItem({ visible: false, parent: '', type: 'file', name: '' });
                    }}
                    placeholder={newItem.parent
                      ? `${newItem.parent}/${newItem.type === 'folder' ? 'subfolder' : 'file.js'}`
                      : (newItem.type === 'folder' ? 'folder-name' : 'filename.html / components/Header.jsx')}
                    className="new-item-input-light"
                    autoFocus
                  />
                </div>
              )}

              <div className="cc-sidebar-tree">
                {getChildren(fileTree, '').map(([path, node]) => (
                  <TreeNode
                    key={path}
                    path={path}
                    node={node}
                    tree={fileTree}
                    level={0}
                    activeFilePath={activeFilePath}
                    onFileClick={openFileInTab}
                    onDelete={deleteTreeItem}
                    expandedFolders={expandedFolders}
                    toggleFolder={f => setExpandedFolders(prev => { const n = new Set(prev); n.has(f) ? n.delete(f) : n.add(f); return n; })}
                    onAddFile={parentPath => {
                      setExpandedFolders(prev => new Set(prev).add(parentPath));
                      setNewItem({ visible: true, parent: parentPath || '', type: 'file', name: '' });
                    }}
                    onAddFolder={parentPath => {
                      setExpandedFolders(prev => new Set(prev).add(parentPath));
                      setNewItem({ visible: true, parent: parentPath || '', type: 'folder', name: '' });
                    }}
                    canEdit={canEdit}
                    renamingItem={renamingItem}
                    setRenamingItem={setRenamingItem}
                    onRenameCommit={renameTreeItem}
                    onMoveStart={pathToMove => setMovingItem({ path: pathToMove, targetFolder: '' })}
                  />
                ))}
              </div>
            </>
          )}

          {activeActivityTab === 'search' && (
            <div className="cc-search-container">
              <div className="cc-sidebar-header">
                <span className="cc-sidebar-title">Search Project</span>
                {isMobile && (
                  <button
                    className="cc-tool-btn"
                    onClick={() => setIsSidebarCollapsed(true)}
                    title="Close Drawer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="cc-search-input-box">
                <input
                  className="cc-search-field"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Find in files..."
                  autoFocus
                />
              </div>
              <div style={{ padding: '12px 14px', fontSize: 11, color: 'var(--cc-text-muted)' }}>
                {searchQuery ? `Searching for "${searchQuery}" in HTML/CSS/JS...` : 'Type to search across workspace files.'}
              </div>
            </div>
          )}

          {activeActivityTab === 'collab' && (
            <div className="cc-search-container">
              <div className="cc-sidebar-header">
                <span className="cc-sidebar-title">Collaborators ({onlineCount})</span>
                {isMobile && (
                  <button
                    className="cc-tool-btn"
                    onClick={() => setIsSidebarCollapsed(true)}
                    title="Close Drawer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="cc-collab-panel">
                <div className="cc-collab-room-bar">
                  <span>Room: <strong style={{ color: '#f1f3f7' }}>{roomId}</strong></span>
                  <button
                    className="cc-tool-btn"
                    onClick={() => {
                      setNameInputDraft(displayName || '');
                      setShowNamePrompt(true);
                    }}
                    title="Change Display Name"
                  >
                    <Pencil size={11} />
                  </button>
                </div>

                {participants.length === 0 ? (
                  <div className="cc-collab-item">
                    <span className="cc-collab-dot" style={{ background: '#10b981' }} />
                    <div className="cc-collab-info">
                      <div className="cc-collab-name-row">
                        <span>{displayName || 'You'}</span>
                        <span className={`cc-role-badge ${isAdmin ? 'admin' : canEdit ? 'editor' : 'viewer'}`}>
                          {isAdmin ? 'Admin' : canEdit ? 'Editor' : 'Viewer'}
                        </span>
                      </div>
                      <div className="cc-collab-meta">Online • {activeFilePath}</div>
                    </div>
                  </div>
                ) : (
                  <div className="cc-collab-list">
                    {participants.map(p => {
                      const isSelf = p.socketId === socketRef.current?.id;
                      return (
                        <div key={p.socketId} className={`cc-collab-item ${!p.online ? 'offline' : ''}`}>
                          <span
                            className="cc-collab-dot"
                            style={{ background: p.online ? (p.color || '#10b981') : '#64748b' }}
                          />
                          <div className="cc-collab-info">
                            <div className="cc-collab-name-row">
                              <span className="cc-collab-name">
                                {p.name}{isSelf ? ' (You)' : ''}
                              </span>
                              <span className={`cc-role-badge ${p.role}`}>
                                {p.role === 'admin' && <Shield size={9} style={{ marginRight: 2 }} />}
                                {p.role === 'admin' ? 'Admin' : p.role === 'editor' ? 'Editor' : 'Viewer'}
                              </span>
                            </div>
                            <div className="cc-collab-meta">
                              <span>{p.online ? 'Online' : 'Offline'}</span>
                              {p.online && p.activeFile && (
                                <span>• {p.activeFile}</span>
                              )}
                              {p.online && p.isEditing && (
                                <span className="cc-collab-editing">Editing</span>
                              )}
                            </div>
                          </div>
                          {isAdmin && !isSelf && p.online && (
                            <div className="cc-collab-actions">
                              <button
                                className="cc-tool-btn"
                                onClick={() => {
                                  const ev = p.role === 'editor' ? 'deny-edit' : 'grant-edit';
                                  socketRef.current?.emit(ev, { requesterSocketId: p.socketId, roomId });
                                }}
                                title={p.role === 'editor' ? 'Set Read-Only' : 'Grant Edit Access'}
                              >
                                <UserCheck size={12} />
                              </button>
                              <button
                                className="cc-tool-btn"
                                onClick={() => socketRef.current?.emit('remove-participant', { targetSocketId: p.socketId, roomId })}
                                title="Remove Participant"
                                style={{ color: '#f87171' }}
                              >
                                <UserMinus size={12} />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {attributions.length > 0 && (
                  <div className="cc-attribution-section">
                    <div className="cc-attribution-title">Recent Code Changes</div>
                    <div className="cc-attribution-list">
                      {attributions.slice(0, 8).map(attr => (
                        <div key={attr.id} className="cc-attribution-item">
                          <span className="cc-collab-dot" style={{ background: attr.color || '#818cf8' }} />
                          <span className="cc-attribution-user">{attr.userName}</span>
                          <span className="cc-attribution-file">{attr.fileName}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>

        {/* ── 3. Central Main Workspace (Monaco Editor & In-IDE Live Preview OR AI Chat) ── */}
        <section className="cc-main-workspace">
          {/* Code Editor Workspace (Kept mounted in DOM so editor state, cursors & Yjs sync are NEVER destroyed) */}
          <div
            style={{
              display: workspaceMode === 'code' ? 'flex' : 'none',
              flexDirection: 'column',
              width: '100%',
              height: '100%',
              minWidth: 0,
              minHeight: 0,
            }}
          >
            {/* Tab Strip */}
            <div className="cc-tabs-strip">
              {openTabs.map(tabPath => {
                const isActive = activeFilePath === tabPath;
                const isDirty = dirtyFiles.has(tabPath);
                return (
                  <div
                    key={tabPath}
                    className={`cc-tab ${isActive ? 'active' : ''}`}
                    onClick={() => setActiveFilePath(tabPath)}
                  >
                    <FileIcon name={tabPath} size={13} />
                    <span>{tabPath}</span>
                    {isDirty && <span className="cc-tab-dirty" />}
                    <button className="cc-tab-close" onClick={e => closeTab(tabPath, e)}>
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Editor Surface: 100% Monaco Editor when preview is off, split view on desktop, full-screen on mobile */}
            <div className="cc-editor-surface">
              {/* Monaco Editor Container */}
              <div
                className="cc-monaco-wrap"
                style={{
                  width: isMobile ? (isPreviewOpen ? '0%' : '100%') : (isPreviewOpen ? `${splitPct}%` : '100%'),
                  display: isMobile && isPreviewOpen ? 'none' : 'block',
                  flex: isMobile ? (isPreviewOpen ? '0 0 0%' : '1 1 100%') : (isPreviewOpen ? `0 0 ${splitPct}%` : '1 1 100%'),
                }}
              >
                <MonacoEditor
                  path={activeFilePath}
                  height="100%"
                  language={activeLanguage}
                  defaultValue={fileTree[activeFilePath]?.value ?? ''}
                  onChange={handleEditorChange}
                  onMount={(editor, monaco) => {
                    editorRef.current = editor;
                    monacoRef.current = monaco;
                    defineCollabCodeTheme(monaco);
                    // Reconcile any tree-init / Yjs updates that arrived while Monaco was loading
                    const currentTree = fileTreeRef.current || {};
                    Object.entries(currentTree).forEach(([fp, node]) => {
                      if (node && node.type === 'file' && typeof node.value === 'string') {
                        syncExternalValueToMonaco(fp, node.value);
                      }
                    });
                    setIsMonacoReady(true);
                    renderRemoteCursors();
                    editor.onDidChangeCursorPosition(e => {
                      setCursorPosition({ line: e.position.lineNumber, column: e.position.column });
                      emitCursorUpdate(editor, false);
                    });
                    editor.onDidChangeCursorSelection(() => {
                      emitCursorUpdate(editor, false);
                    });
                    editor.onDidChangeModel(() => {
                      requestAnimationFrame(() => {
                        const pos = editor.getPosition();
                        if (pos) setCursorPosition({ line: pos.lineNumber, column: pos.column });
                        renderRemoteCursors();
                      });
                    });
                  }}
                  theme="collabcode-dark"
                  options={{
                    minimap: { enabled: !isMobile, maxColumn: 80, renderCharacters: false },
                    fontSize: isMobile ? 12.5 : 13.5,
                    fontFamily: "'JetBrains Mono', Consolas, monospace",
                    fontLigatures: true,
                    lineNumbers: 'on',
                    wordWrap: 'on',
                    cursorBlinking: 'smooth',
                    renderLineHighlight: 'all',
                    bracketPairColorization: { enabled: true },
                    autoClosingBrackets: 'always',
                    autoClosingQuotes: 'always',
                    readOnly: !canEdit,
                    automaticLayout: true,
                    scrollbar: {
                      verticalScrollbarSize: isMobile ? 6 : 10,
                      horizontalScrollbarSize: isMobile ? 6 : 10,
                      alwaysConsumeMouseWheel: false,
                    },
                  }}
                />
              </div>

              {/* Split Resizer Handle (Visible ONLY on desktop when preview is open) */}
              {!isMobile && isPreviewOpen && (
                <div className="resize-handle-split" onMouseDown={onSplitDragStart} />
              )}

              {/* In-IDE Live Website Preview Pane (Full width on mobile, split on desktop) */}
              {isPreviewOpen && (
                <div
                  className={`cc-preview-pane ${isMobile ? 'mobile-fullscreen' : ''}`}
                  style={{
                    width: isMobile ? '100%' : `${100 - splitPct}%`,
                    flex: isMobile ? '1 1 100%' : `0 0 ${100 - splitPct}%`,
                  }}
                >
                  {/* Preview Pane Header */}
                  <div className="cc-preview-pane-header">
                    <div className="cc-preview-pane-title">
                      {isMobile && (
                        <button
                          className="cc-preview-back-btn"
                          onClick={() => {
                            setIsPreviewOpen(false);
                            setTimeout(() => editorRef.current?.layout(), 50);
                          }}
                          title="Return to Code Editor"
                        >
                          <ArrowLeft size={13} />
                          <span>Code</span>
                        </button>
                      )}
                      <Globe size={13} color="#10b981" />
                      <span>Live Preview</span>
                      <span className="cc-preview-file-tag">{previewFilePath}</span>
                    </div>
                    <div className="cc-preview-pane-actions">
                      <button
                        className="cc-tool-btn"
                        onClick={() => {
                          setSrcDoc(buildSrcDoc(fileTreeRef.current, previewFilePath, previewStorageRef.current));
                          setPreviewKey(k => k + 1);
                        }}
                        title="Reload Preview"
                      >
                        <RefreshCw size={12} />
                      </button>
                      <button
                        className="cc-tool-btn"
                        onClick={() => {
                          setIsPreviewOpen(false);
                          setTimeout(() => editorRef.current?.layout(), 50);
                        }}
                        title="Close Preview (Return to Editor)"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>

                  {/* Preview Frame Container */}
                  <div className="cc-preview-frame-wrap">
                    <iframe
                      ref={previewIframeRef}
                      key={previewKey}
                      title="CollabCode In-IDE Live Preview"
                      srcDoc={srcDoc}
                      sandbox="allow-scripts allow-modals"
                      className="cc-preview-iframe"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* AI Chat Workspace (Kept mounted in DOM so chat state, scrolling & active requests are NEVER destroyed on switch) */}
          <div
            style={{
              display: workspaceMode === 'ai' ? 'flex' : 'none',
              flexDirection: 'column',
              width: '100%',
              height: '100%',
              minWidth: 0,
              minHeight: 0,
            }}
          >
            <AiChatWorkspace
              onSwitchToCode={() => setWorkspaceMode('code')}
              activeFileName={activeFilePath}
              roomId={roomId}
              fileTree={fileTree}
              messages={aiMessages}
              setMessages={setAiMessages}
              inputPrompt={aiInputPrompt}
              setInputPrompt={setAiInputPrompt}
              isLoading={isAiLoading}
              setIsLoading={setIsAiLoading}
              errorMessage={aiErrorMessage}
              setErrorMessage={setAiErrorMessage}
              isVisible={workspaceMode === 'ai'}
              onApproveProposal={handleApproveProposal}
              onRejectProposal={handleRejectProposal}
              onRunRuntimeTests={handleRunRuntimeTests}
              runtimeConsoleLogs={runtimeConsoleLogs}
            />
          </div>
        </section>
      </div>

      {/* ── 4. Status Bar (Footer) ───────────────────────────────────────────── */}
      <footer className="cc-statusbar">
        <div className="cc-status-group">
          <div className="cc-status-pill accent">
            <Radio size={11} style={{ marginRight: 3 }} />
            <span>{isConnected ? `Collab: Connected (${onlineCount})` : 'Collab: Local'}</span>
          </div>

          {(() => {
            const fileAttr = attributions.find(a => a.fileName === activeFilePath);
            if (!fileAttr) return null;
            return (
              <div className="cc-status-pill" title={`Last edited by ${fileAttr.userName}`}>
                <span className="cc-collab-dot" style={{ background: fileAttr.color || '#818cf8', marginRight: 5 }} />
                <span>Edited by {fileAttr.userName}</span>
              </div>
            );
          })()}

          <div
            className={`cc-status-pill clickable ${workspaceMode === 'ai' ? 'accent' : ''}`}
            onClick={() => setWorkspaceMode(prev => prev === 'ai' ? 'code' : 'ai')}
            title="Toggle CollabCode AI Chat"
          >
            <Terminal size={12} strokeWidth={1.5} style={{ marginRight: 4, color: 'var(--cc-accent)' }} />
            <span>CollabCode AI</span>
          </div>
        </div>

        <div className="cc-status-group">
          {/* Live Preview status toggle */}
          <div
            className={`cc-status-pill clickable ${isPreviewOpen ? 'accent' : ''}`}
            onClick={() => setIsPreviewOpen(prev => !prev)}
            title="Toggle Live In-IDE Preview"
          >
            <Globe size={11} style={{ marginRight: 3, color: isPreviewOpen ? '#10b981' : 'inherit' }} />
            <span>{isPreviewOpen ? 'Preview: On' : 'Preview: Off'}</span>
          </div>

          <div className="cc-status-pill">Ln {cursorPosition.line}, Col {cursorPosition.column}</div>
          <div className="cc-status-pill">Spaces: 2</div>
          <div className="cc-status-pill">UTF-8</div>
          <div className="cc-status-pill clickable" style={{ color: 'var(--cc-text-primary)', fontWeight: 600 }}>
            {getLanguageDisplayName(activeLanguage)}
          </div>
        </div>
      </footer>

      {/* ── 5. Mobile Bottom Navigation Bar (Visible on mobile/tablet screens < 768px) ── */}
      {isMobile && (
        <nav className="cc-mobile-bottom-bar" aria-label="Mobile workspace navigation">
          <button
            className={`cc-mobile-nav-btn ${workspaceMode === 'code' && !isSidebarCollapsed && activeActivityTab === 'explorer' ? 'active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              setActiveActivityTab('explorer');
              setIsSidebarCollapsed(!isSidebarCollapsed);
            }}
            title="Files Explorer"
          >
            <Files size={18} />
            <span>Files</span>
          </button>

          <button
            className={`cc-mobile-nav-btn ${workspaceMode === 'code' && !isSidebarCollapsed && activeActivityTab === 'search' ? 'active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              setActiveActivityTab('search');
              setIsSidebarCollapsed(false);
            }}
            title="Search Files"
          >
            <Search size={18} />
            <span>Search</span>
          </button>

          <button
            className={`cc-mobile-nav-btn ${workspaceMode === 'code' && isSidebarCollapsed && !isPreviewOpen ? 'active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              setIsSidebarCollapsed(true);
              setIsPreviewOpen(false);
              setTimeout(() => editorRef.current?.layout(), 50);
            }}
            title="Code Editor"
          >
            <Code2 size={18} />
            <span>Code</span>
          </button>

          <button
            className={`cc-mobile-nav-btn ${workspaceMode === 'code' && isPreviewOpen ? 'active preview-active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              setIsSidebarCollapsed(true);
              setIsPreviewOpen(prev => !prev);
              setTimeout(() => editorRef.current?.layout(), 50);
            }}
            title="Live Web Preview"
          >
            <Globe size={18} />
            <span>Preview</span>
          </button>

          <button
            className={`cc-mobile-nav-btn ${workspaceMode === 'ai' ? 'active ai-active' : ''}`}
            onClick={() => {
              setWorkspaceMode(prev => prev === 'ai' ? 'code' : 'ai');
              setIsSidebarCollapsed(true);
              setIsPreviewOpen(false);
            }}
            title="AI Coding Chatbot"
          >
            <Terminal size={18} strokeWidth={1.5} />
            <span>AI Chat</span>
          </button>

          <button
            className={`cc-mobile-nav-btn ${workspaceMode === 'code' && !isSidebarCollapsed && activeActivityTab === 'collab' ? 'active' : ''}`}
            onClick={() => {
              setWorkspaceMode('code');
              setActiveActivityTab('collab');
              setIsSidebarCollapsed(!isSidebarCollapsed);
            }}
            title="Collaboration"
          >
            <Users size={18} />
            <span>Collab</span>
          </button>
        </nav>
      )}

      {/* Display Name Prompt Modal on First Room Join */}
      {showNamePrompt && (
        <div className="cc-modal-overlay" onClick={() => setShowNamePrompt(false)}>
          <div className="cc-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cc-modal-title">Join Room {roomId}</div>
            <div className="cc-modal-subtitle">
              Enter your display name so collaborators can see your cursor and code attribution.
            </div>
            <input
              className="cc-modal-input"
              value={nameInputDraft}
              onChange={e => setNameInputDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && nameInputDraft.trim()) {
                  const clean = nameInputDraft.trim().slice(0, 32);
                  setDisplayName(clean);
                  sessionStorage.setItem(`collab_display_name_${roomId}`, clean);
                  localStorage.setItem('collab_default_name', clean);
                  socketRef.current?.emit('update-participant', roomId, { name: clean });
                  setShowNamePrompt(false);
                }
              }}
              placeholder="e.g. Alex, Sam"
              maxLength={32}
              autoFocus
            />
            <div className="cc-modal-actions">
              <button
                className="cc-modal-btn secondary"
                onClick={() => setShowNamePrompt(false)}
              >
                Skip
              </button>
              <button
                className="cc-modal-btn primary"
                onClick={() => {
                  const clean = nameInputDraft.trim().slice(0, 32);
                  if (!clean) return;
                  setDisplayName(clean);
                  sessionStorage.setItem(`collab_display_name_${roomId}`, clean);
                  localStorage.setItem('collab_default_name', clean);
                  socketRef.current?.emit('update-participant', roomId, { name: clean });
                  setShowNamePrompt(false);
                }}
              >
                Save Name
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move File / Folder Modal */}
      {movingItem && (
        <div className="cc-modal-overlay" onClick={() => setMovingItem(null)}>
          <div className="cc-modal-card" onClick={e => e.stopPropagation()}>
            <div className="cc-modal-title">Move "{movingItem.path}"</div>
            <div className="cc-modal-subtitle">
              Enter destination folder path (leave empty for project root).
            </div>
            <input
              className="cc-modal-input"
              value={movingItem.targetFolder}
              onChange={e => setMovingItem(p => ({ ...p, targetFolder: e.target.value }))}
              onKeyDown={e => {
                if (e.key === 'Enter') moveTreeItem(movingItem.path, movingItem.targetFolder);
                if (e.key === 'Escape') setMovingItem(null);
              }}
              placeholder="e.g. components or styles (blank = root)"
              autoFocus
            />
            <div className="cc-modal-actions">
              <button className="cc-modal-btn secondary" onClick={() => setMovingItem(null)}>
                Cancel
              </button>
              <button
                className="cc-modal-btn primary"
                onClick={() => moveTreeItem(movingItem.path, movingItem.targetFolder)}
              >
                Move
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
