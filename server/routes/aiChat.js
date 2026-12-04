const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
require('dotenv').config();

const { TOOL_DEFINITIONS, executeTool } = require('../tools/projectTools');
const { applyProposal, rejectProposal, getProposal } = require('../tools/proposalManager');
const { handlePlanUserDecision, controlPlanExecution, updatePlanStep } = require('../tools/taskExecutionEngine');

const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const PRIMARY_OPENROUTER_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const MAX_TOOL_ITERATIONS = 4;
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

function getConfiguredProviders() {
  const providers = [];
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  if (openrouterKey) {
    providers.push({
      name: 'openrouter',
      url: OPENROUTER_API_URL,
      apiKey: openrouterKey,
      model: (process.env.OPENROUTER_MODEL || PRIMARY_OPENROUTER_MODEL).trim(),
      headers: {
        'HTTP-Referer': (process.env.OPENROUTER_REFERER || 'http://localhost:5173').trim(),
        'X-Title': 'CollabCode AI',
      },
      timeoutMs: 45000,
    });
  }
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  if (groqKey) {
    providers.push({
      name: 'groq',
      url: GROQ_API_URL,
      apiKey: groqKey,
      model: (process.env.GROQ_MODEL || DEFAULT_MODEL).trim(),
      headers: {},
      timeoutMs: 45000,
    });
  }
  return providers;
}

// ─── Token Usage Tracking & Request Deduplication ──────────────────────────
const MAX_USAGE_RECORDS = 200;
const DEDUPE_CACHE_TTL_MS = 3000;
const inFlightRequests = new Map();
const recentResponseCache = new Map();

const usageTracker = {
  sessionStart: new Date().toISOString(),
  totalGroqCalls: 0,
  fallbackCount: 0,
  deterministicBypassCount: 0,
  dedupedCount: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalTokens: 0,
  byPurpose: {},
  recentCalls: [],
};

function recordGroqUsage({ purpose = 'chat', provider = 'groq', model = DEFAULT_MODEL, usage = null, status = 200, durationMs = 0, roomId = null }) {
  const inputTokens = Number(usage?.prompt_tokens) || 0;
  const outputTokens = Number(usage?.completion_tokens) || 0;
  const totalTokens = Number(usage?.total_tokens) || (inputTokens + outputTokens);

  usageTracker.totalGroqCalls += 1;
  usageTracker.totalInputTokens += inputTokens;
  usageTracker.totalOutputTokens += outputTokens;
  usageTracker.totalTokens += totalTokens;

  if (!usageTracker.byPurpose[purpose]) {
    usageTracker.byPurpose[purpose] = { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, errors: 0 };
  }
  const bucket = usageTracker.byPurpose[purpose];
  bucket.calls += 1;
  bucket.inputTokens += inputTokens;
  bucket.outputTokens += outputTokens;
  bucket.totalTokens += totalTokens;
  if (status >= 400) bucket.errors += 1;

  usageTracker.recentCalls.push({
    timestamp: new Date().toISOString(),
    purpose,
    provider,
    model,
    status,
    inputTokens,
    outputTokens,
    totalTokens,
    durationMs,
    roomId: roomId || undefined,
  });
  if (usageTracker.recentCalls.length > MAX_USAGE_RECORDS) {
    usageTracker.recentCalls.shift();
  }

  console.log(
    `[AI Usage] provider=${provider} purpose=${purpose} model=${model} status=${status} in=${inputTokens} out=${outputTokens} total=${totalTokens} sessionTotal=${usageTracker.totalTokens} durationMs=${durationMs}`
  );
  return { inputTokens, outputTokens, totalTokens };
}

function getUsageSummary() {
  const topConsumers = Object.entries(usageTracker.byPurpose)
    .map(([purpose, stats]) => ({
      purpose,
      ...stats,
      avgTokensPerCall: stats.calls > 0 ? Math.round(stats.totalTokens / stats.calls) : 0,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);

  return {
    sessionStart: usageTracker.sessionStart,
    totalGroqCalls: usageTracker.totalGroqCalls,
    fallbackCount: usageTracker.fallbackCount,
    deterministicBypassCount: usageTracker.deterministicBypassCount,
    dedupedCount: usageTracker.dedupedCount,
    totalInputTokens: usageTracker.totalInputTokens,
    totalOutputTokens: usageTracker.totalOutputTokens,
    totalTokens: usageTracker.totalTokens,
    topConsumers,
    recentCalls: usageTracker.recentCalls.slice(-25),
  };
}

function getFileNodeContent(node) {
  return typeof node === 'string' ? node : (node?.value ?? node?.content ?? '');
}

function computeRequestDedupeKey({ roomId, model, messages, fileTree, taskPlan }) {
  const lastMsg = messages[messages.length - 1]?.content || '';
  const treePairs = fileTree
    ? Object.entries(fileTree).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, getFileNodeContent(v)])
    : [];
  const planSig = taskPlan
    ? {
        planId: taskPlan.planId,
        status: taskPlan.status,
        steps: (taskPlan.steps || []).map(s => `${s.id}:${s.status}`),
      }
    : null;
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ roomId: roomId || null, model, lastMsg, count: messages.length, treePairs, planSig }))
    .digest('hex');
}

/**
 * Build a compact project snapshot. Fits small projects in full so the LLM never wastes turns calling read_file.
 */
function buildCompactFileSnapshot(fileTree, lastUserText, activeTaskPlan) {
  if (!fileTree || typeof fileTree !== 'object') return { text: '', allFilesComplete: false };
  const allEntries = Object.entries(fileTree).filter(([, n]) => n && (typeof n === 'string' || n.type !== 'folder'));
  const entries = allEntries.slice(0, 20);
  if (entries.length === 0) return { text: '', allFilesComplete: false };

  const lowerPrompt = (lastUserText || '').toLowerCase();
  const prioritySet = new Set();

  for (const [p] of entries) {
    const base = p.split('/').pop().toLowerCase();
    if (lowerPrompt.includes(p.toLowerCase()) || lowerPrompt.includes(base)) {
      prioritySet.add(p);
    }
  }

  if (activeTaskPlan && Array.isArray(activeTaskPlan.steps)) {
    const currentStep = activeTaskPlan.steps.find(s => s.status === 'in_progress') || activeTaskPlan.steps.find(s => s.status === 'pending');
    if (currentStep && Array.isArray(currentStep.targetFiles)) {
      for (const tf of currentStep.targetFiles) {
        if (fileTree[tf]) prioritySet.add(tf);
      }
    }
  }

  const ordered = [
    ...entries.filter(([p]) => prioritySet.has(p)),
    ...entries.filter(([p]) => !prioritySet.has(p)),
  ];

  const manifest = entries.map(([p, n]) => `${p} (${getFileNodeContent(n).length} chars)`).join(', ');
  let totalSnapshotChars = 0;
  const MAX_TOTAL_SNAPSHOT_CHARS = 7500;
  const snapshotParts = [];
  let truncatedCount = allEntries.length > entries.length ? 1 : 0;

  for (const [p, node] of ordered) {
    const content = getFileNodeContent(node);
    const remaining = MAX_TOTAL_SNAPSHOT_CHARS - totalSnapshotChars;
    if (remaining <= 100) {
      truncatedCount += 1;
      continue;
    }
    const isPriority = prioritySet.has(p) || prioritySet.size === 0;
    const perFileLimit = Math.min(isPriority ? 3500 : 3000, remaining);
    const isTruncated = content.length > perFileLimit;
    if (isTruncated) truncatedCount += 1;
    const preview = isTruncated ? content.slice(0, perFileLimit) + '\n... [truncated]' : content;
    const block = `--- File: ${p} (${isTruncated ? 'partial' : 'COMPLETE'}) ---\n${preview || '(empty)'}`;
    snapshotParts.push(block);
    totalSnapshotChars += block.length;
  }

  const allFilesComplete = truncatedCount === 0;
  const instruction = allFilesComplete
    ? `(All ${entries.length} project files are COMPLETE above. Do NOT call read_file or list_files; immediately invoke create_task_plan, propose_file_edit, diagnose_code, or answer.)`
    : `(Use read_file only for [truncated] files or search_code; proceed directly with the required tool.)`;

  return {
    text: `\n\nPROJECT FILE INDEX: ${manifest}\nPROJECT FILES:\n${snapshotParts.join('\n\n')}\n${instruction}`,
    allFilesComplete,
  };
}

function formatDiagnosticsMarkdown(result) {
  const diag = result?.diagnostics;
  if (!diag) return result?.message || 'Diagnostics finished.';
  const s = diag.summary || {};
  const lines = [
    `Static Validation Summary: **${s.confirmedErrorCount || 0} confirmed error(s)**, **${s.potentialIssueCount || 0} potential issue(s)**, **${s.mismatchCount || 0} cross-file mismatch(es)**.`,
  ];
  for (const err of (diag.confirmedErrors || []).slice(0, 12)) {
    lines.push(`- [Error] \`${err.file || 'project'}\`${err.line ? `:${err.line}` : ''} — ${err.message || err.description}`);
  }
  for (const issue of (diag.potentialIssues || []).slice(0, 10)) {
    lines.push(`- [Warning] \`${issue.file || 'project'}\`${issue.line ? `:${issue.line}` : ''} — ${issue.message || issue.description}`);
  }
  for (const mm of (diag.crossFileMismatches || []).slice(0, 10)) {
    lines.push(`- [Mismatch] ${mm.message || mm.description || JSON.stringify(mm)}`);
  }
  return lines.join('\n');
}

function formatTestResultsMarkdown(testResults) {
  const s = testResults?.summary || {};
  const lines = [
    `Automated Test Results: **${s.passed || 0} Passed**, **${s.failed || 0} Failed**, **${s.notTested || 0} Not Tested**.`,
  ];
  for (const tc of (testResults?.results || []).slice(0, 15)) {
    const statusLabel = String(tc.status || 'unknown').toUpperCase();
    const detail = tc.errorDetails || tc.actual || tc.message || '';
    lines.push(`- [${statusLabel}] ${tc.name || tc.id}${detail ? ` — ${detail}` : ''}`);
  }
  return lines.join('\n');
}

/**
 * Rule 1 & Rule 4: Execute purely deterministic file reading, comparison, syntax validation,
 * static test execution, and completed-step guards directly without spending Groq tokens.
 */
function tryDeterministicResponse({ lastUserText, hasProjectContext, fileTree, activeTaskPlan, roomId }) {
  const trimmed = (lastUserText || '').trim();
  const explicitRegenerate = /\b(regenerate|redo|re-run|rerun|retry|again|force)\b/i.test(trimmed);

  // Guard 1: Never regenerate an already completed step or approved proposal unless explicitly requested
  if (activeTaskPlan && Array.isArray(activeTaskPlan.steps) && !explicitRegenerate) {
    const stepMatch = trimmed.match(/\b(STEP-\d+)\b/i);
    if (stepMatch) {
      const matchedStep = activeTaskPlan.steps.find(s => String(s.id).toUpperCase() === stepMatch[1].toUpperCase());
      if (matchedStep && matchedStep.status === 'completed') {
        return {
          reason: 'completed_step_guard',
          content: `Step **${matchedStep.id}** ("${matchedStep.title}") is already completed${matchedStep.outputSummary ? `: ${matchedStep.outputSummary}` : '.'} To re-run it, explicitly ask to regenerate or redo ${matchedStep.id}.`,
          taskPlan: activeTaskPlan,
        };
      }
    }

    if (
      activeTaskPlan.status === 'completed' &&
      /^(?:please\s+)?(?:continue|resume|execute(?:\s+next(?:\s+step)?)?|next\s+step)\b/i.test(trimmed)
    ) {
      return {
        reason: 'completed_plan_guard',
        content: `Plan **"${activeTaskPlan.title}"** is already completed.`,
        taskPlan: activeTaskPlan,
      };
    }
  }

  if (!hasProjectContext || activeTaskPlan) {
    return null;
  }

  // Deterministic 1: Pure list files request
  if (/^(?:please\s+)?(?:list|show|what\s+are)\s+(?:all\s+)?(?:the\s+)?(?:project\s+)?files(?:\s+in\s+(?:the\s+)?project)?\s*\??$/i.test(trimmed)) {
    const res = executeTool('list_files', {}, fileTree, roomId);
    const files = Array.isArray(res.files) ? res.files : [];
    const listText = files.length > 0
      ? files.map(f => `- \`${f.path}\` (${getFileNodeContent(fileTree[f.path]).length} chars)`).join('\n')
      : 'No files found in the workspace.';
    return {
      reason: 'deterministic_list_files',
      content: `Project files (${files.length}):\n${listText}`,
      toolCalls: [{ tool: 'list_files', args: {}, success: res.success !== false }],
    };
  }

  // Deterministic 2: Pure single-file read request (no ask to explain/analyze/fix/edit)
  const readMatch = trimmed.match(
    /^(?:please\s+)?(?:read|show|open|view|print|display|cat|get)\s+(?:the\s+)?(?:file\s+|contents?\s+of\s+)?["'`]?([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+)["'`]?(?:\s+file)?\s*\??$/i
  );
  if (readMatch && !/\b(explain|analyze|summarize|review|debug|fix|edit|modify|update|change|refactor|improve)\b/i.test(trimmed)) {
    const targetPath = readMatch[1];
    const res = executeTool('read_file', { path: targetPath }, fileTree, roomId);
    if (res.success) {
      const ext = (targetPath.match(/\.([^.]+)$/) || ['', ''])[1].toLowerCase();
      return {
        reason: 'deterministic_read_file',
        content: `Contents of \`${res.path || targetPath}\` (${res.lines || 0} lines):\n\`\`\`${ext}\n${res.content || ''}\n\`\`\``,
        toolCalls: [{ tool: 'read_file', args: { path: targetPath }, success: true }],
      };
    }
    return {
      reason: 'deterministic_read_missing',
      content: res.error || `File \`${targetPath}\` was not found in the current workspace.`,
      toolCalls: [{ tool: 'read_file', args: { path: targetPath }, success: false }],
    };
  }

  // Deterministic 3: Pure file comparison
  if (
    /\b(compare|diff)\b/i.test(trimmed) &&
    !/\b(edit|modify|fix|update|merge|apply|propose|explain\s+why|refactor)\b/i.test(trimmed)
  ) {
    const mentioned = Object.keys(fileTree).filter(p => trimmed.toLowerCase().includes(p.toLowerCase()));
    if (mentioned.length >= 2) {
      const [fileA, fileB] = mentioned;
      const linesA = getFileNodeContent(fileTree[fileA]).split(/\r?\n/);
      const linesB = getFileNodeContent(fileTree[fileB]).split(/\r?\n/);
      const diffs = [];
      const maxLen = Math.max(linesA.length, linesB.length);
      for (let idx = 0; idx < maxLen; idx++) {
        if ((linesA[idx] ?? null) !== (linesB[idx] ?? null)) {
          diffs.push(`Line ${idx + 1}: \`${fileA}\`=${JSON.stringify(linesA[idx] ?? '(EOF)')} | \`${fileB}\`=${JSON.stringify(linesB[idx] ?? '(EOF)')}`);
        }
      }
      const summary = diffs.length === 0
        ? `\`${fileA}\` and \`${fileB}\` are identical (${linesA.length} lines).`
        : `Comparison between \`${fileA}\` (${linesA.length} lines) and \`${fileB}\` (${linesB.length} lines) — **${diffs.length} differing line(s)**:\n${diffs.slice(0, 20).join('\n')}`;
      return { reason: 'deterministic_compare', content: summary };
    }
  }

  // Deterministic 4: Pure syntax / static validation without asking for fixes
  if (
    /\b(?:check\s+syntax|syntax\s+check|validate\s+(?:the\s+)?(?:code|html|css|js|files?|project)|static\s+(?:analysis|check)|lint(?:\s+project|\s+files?)?)\b/i.test(trimmed) &&
    !/\b(fix|propose|edit|modify|update|change|patch|refactor|how\s+to)\b/i.test(trimmed)
  ) {
    const res = executeTool('diagnose_code', {}, fileTree, roomId);
    return {
      reason: 'deterministic_syntax_validation',
      content: formatDiagnosticsMarkdown(res),
      toolCalls: [{ tool: 'diagnose_code', args: {}, success: res.success !== false }],
    };
  }

  // Deterministic 5: Pure static test execution command
  if (/^(?:please\s+)?(?:run|execute)\s+(?:all\s+|the\s+)?(?:project\s+|static\s+|contract\s+)?tests?\s*\??$/i.test(trimmed)) {
    const res = executeTool('run_project_tests', {}, fileTree, roomId);
    return {
      reason: 'deterministic_run_tests',
      content: formatTestResultsMarkdown(res.testResults),
      testResults: res.testResults || undefined,
      toolCalls: [{ tool: 'run_project_tests', args: {}, success: res.success !== false }],
    };
  }

  return null;
}

const GENERAL_SYSTEM_PROMPT = `You are CollabCode AI, an intelligent coding assistant integrated into a collaborative web development IDE.
Answer programming questions clearly in concise Markdown with code blocks. Do not attempt to invoke tools.`;

const SYSTEM_PROMPT = `You are CollabCode AI, an intelligent coding agent integrated into a collaborative web development IDE.

CORE WORKFLOW & TOOLS:
1. INSPECTION (Phase 1): Inspect real project files using read_file, list_files, and search_code. Never fabricate file contents.
2. CODE GENERATION & DIFF PREVIEW (Phase 2): To add, modify, or create HTML, CSS, or JS files, ALWAYS invoke propose_file_edit or propose_file_changes. Files will only be modified after the user explicitly approves the line-by-line Diff Preview. Only HTML, CSS, and JS are editable.
3. DEBUGGING & ROOT CAUSE ANALYSIS (Phase 3): When diagnosing errors, UI issues, or broken scripts, call diagnose_code. Identify root causes with exact line numbers and propose fixes via propose_file_edit.
4. STATIC TESTING & TEST PLANNING (Phase 4): Call generate_test_plan and run_project_tests to validate contracts and edge cases. Report honest results (Passed | Failed | Not Tested).
5. RUNTIME BROWSER TESTING (Phase 5): For interactive DOM tests or preview exceptions, use analyze_runtime_test_failure. User code is executed safely in an isolated browser iframe harness.
6. MULTI-STEP TASK EXECUTION AGENT (Phase 6):
   - For multi-step tasks, new features, or multi-file changes (when no approved plan exists yet): call create_task_plan with a concise title, goal, and ordered steps (with unique IDs like STEP-1, targetFiles, dependencies, actionType, verificationCriteria), then await explicit user approval before executing any step. When project files are already provided in CURRENT PROJECT FILES, start plans directly with modify_file steps (e.g. STEP-1 style.css, STEP-2 index.html, STEP-3 script.js) without a redundant inspect step.
   - SEQUENTIAL EXECUTION: When executing a step of an approved plan, mark an inspect step completed via update_task_step once inspected, or for modify_file steps invoke propose_file_edit (or propose_file_changes) ONLY for the current step's file(s). Never mark a modify_file step completed before the user approves its diff preview, and stop to await diff approval before proceeding to dependent steps. Maximum 2 recovery attempts before marking blocked.
7. GENERAL ADVICE: For non-project programming questions, answer directly in concise Markdown with code blocks without calling tools.`;

/**
 * Summarize bulky tool payloads (like full file diffs or test suites) before sending back to Groq,
 * keeping essential metadata so TPM usage stays low while UI receives the full payload.
 */
function summarizeToolResultForLlm(toolName, toolResult) {
  if (!toolResult || typeof toolResult !== 'object') return toolResult;

  if ((toolName === 'propose_file_edit' || toolName === 'propose_file_changes') && toolResult.proposal) {
    return {
      success: toolResult.success,
      message: toolResult.message,
      proposalId: toolResult.proposal.proposalId,
      status: toolResult.proposal.status,
      changes: toolResult.proposal.changes.map(c => ({
        path: c.path,
        action: c.action,
        stats: c.stats,
      })),
    };
  }

  if ((toolName === 'create_task_plan' || toolName === 'update_task_step') && toolResult.taskPlan) {
    return {
      success: toolResult.success,
      message: toolResult.message,
      planId: toolResult.taskPlan.planId,
      title: toolResult.taskPlan.title,
      status: toolResult.taskPlan.status,
      steps: toolResult.taskPlan.steps.map(s => ({
        id: s.id,
        title: s.title,
        status: s.status,
        targetFiles: s.targetFiles,
      })),
    };
  }

  return toolResult;
}

/**
 * Select only the tools relevant for this request (avoiding unnecessary tool schemas on Groq).
 */
function selectToolsForRequest(hasProjectContext, activeTaskPlan, messages, fileTree, { allFilesComplete = false } = {}) {
  if (!hasProjectContext && !activeTaskPlan) {
    return null;
  }

  const lastUserText = ([...messages].reverse().find(m => m.role === 'user')?.content || '').toLowerCase();
  const fileNames = fileTree ? Object.keys(fileTree).map(f => f.toLowerCase()) : [];
  const mentionsFile = fileNames.some(fn => lastUserText.includes(fn));

  const needsProjectAction =
    Boolean(activeTaskPlan) ||
    mentionsFile ||
    /\b(project|files?|folder|structure|codebase|workspace|read|inspect|list|search|find|edit|modify|update|change|add|create|write|build|make|implement|fix|bug|debug|diagnose|error|broken|issue|test|plan|step|steps|approve|execute|continue|resume|html|css|js|javascript|button|page|form|counter|calculator|navbar|theme|dark|light|style|script)\b/i.test(lastUserText);

  if (!needsProjectAction) {
    return null;
  }

  const allowed = new Set([
    'propose_file_edit',
    'propose_file_changes',
  ]);

  const needsReadOrSearch = /\b(search|find|grep|missing|nonexistent|exist|structure)\b/i.test(lastUserText);
  if (!allFilesComplete || needsReadOrSearch) {
    allowed.add('list_files');
    allowed.add('read_file');
    allowed.add('search_code');
  }

  if (activeTaskPlan) {
    allowed.add('update_task_step');
    if (/\b(new plan|replan|create plan|modify plan)\b/i.test(lastUserText)) {
      allowed.add('create_task_plan');
    }
  } else if (/\b(plan|steps|break|multi[- ]?step|workflow|feature|implement|build|add .* and )\b/i.test(lastUserText)) {
    allowed.add('create_task_plan');
  }

  if (
    /\b(bug|debug|diagnose|error|broken|fix|fail|null|syntax|issue|typeerror|referenceerror|not working|why)\b/i.test(lastUserText) ||
    activeTaskPlan?.steps?.some(s => s.status === 'failed' || s.actionType === 'debug')
  ) {
    allowed.add('diagnose_code');
  }

  if (
    /\b(test|tests|testing|verify|edge|validat|runtime|preview|calculator|counter|form)\b/i.test(lastUserText) ||
    activeTaskPlan?.steps?.some(s => s.actionType === 'test' || s.actionType === 'verify')
  ) {
    allowed.add('generate_test_plan');
    allowed.add('run_project_tests');
    allowed.add('analyze_runtime_test_failure');
  }

  return TOOL_DEFINITIONS.filter(t => allowed.has(t.function?.name));
}

/**
 * GET /api/ai/status
 * Check if CollabCode AI service is configured
 */
router.get('/status', (req, res) => {
  const providers = getConfiguredProviders();
  res.json({
    available: providers.length > 0,
    agent: true,
    name: 'CollabCode AI',
  });
});

/**
 * GET /api/ai/usage
 * Token consumption telemetry and top consumers for this session
 */
router.get('/usage', (req, res) => {
  res.json({
    success: true,
    ...getUsageSummary(),
  });
});

function shouldFallbackOnError(err) {
  if (!err) return false;
  if (err.name === 'AbortError') return true;
  if (err.emptyResponse) return true;
  const status = Number(err.status) || 0;
  if ([401, 402, 403, 404, 408, 429].includes(status) || status >= 500) return true;
  const msg = String(err.message || '');
  return (
    err.code === 'ENOTFOUND' ||
    err.cause?.code === 'ENOTFOUND' ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('rate limit') ||
    msg.includes('quota')
  );
}

async function consumeOpenAiSseStream(response, onToken) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return response.json();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let model = null;
  let usage = null;
  let finishReason = null;
  let fullContent = '';
  let hasToolCalls = false;
  const toolCallsMap = new Map();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let nlIdx;
    while ((nlIdx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nlIdx).trim();
      buffer = buffer.slice(nlIdx + 1);
      if (!line || !line.startsWith('data:')) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === '[DONE]') continue;

      let chunk;
      try {
        chunk = JSON.parse(raw);
      } catch {
        continue;
      }

      if (chunk.model) model = chunk.model;
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finishReason = choice.finish_reason;

      const delta = choice.delta || {};
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        fullContent += delta.content;
        if (!hasToolCalls && typeof onToken === 'function') {
          onToken(delta.content);
        }
      }

      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
        hasToolCalls = true;
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (!toolCallsMap.has(idx)) {
            toolCallsMap.set(idx, {
              id: tc.id || `call_${idx}`,
              type: tc.type || 'function',
              function: { name: '', arguments: '' },
            });
          }
          const entry = toolCallsMap.get(idx);
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.function.name += tc.function.name;
          if (tc.function?.arguments) entry.function.arguments += tc.function.arguments;
        }
      }
    }
  }

  const toolCalls = [...toolCallsMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, v]) => v);

  return {
    model,
    usage,
    choices: [
      {
        finish_reason: finishReason || (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
        message: {
          role: 'assistant',
          content: fullContent || null,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
      },
    ],
  };
}

/**
 * Call a single AI provider (OpenRouter or Groq) with messages and optional tools.
 * Rule 3: Never auto-retry on HTTP 429, TPD quota limits, or AbortError.
 * Rule 6: Log every request's provider, model, input/output/total tokens, and purpose.
 */
async function callProvider(provider, messages, { tools = null, toolChoice = 'auto', maxTokens = 2000, purpose = 'agent_chat', roomId = null, stream = false, onToken = null } = {}) {
  const effectiveMaxTokens = provider.name === 'openrouter' ? Math.max(maxTokens, 2000) : maxTokens;
  const payload = {
    model: provider.model,
    messages,
    temperature: 0.5,
    max_tokens: effectiveMaxTokens,
  };

  if (stream) {
    payload.stream = true;
    payload.stream_options = { include_usage: true };
  }

  if (Array.isArray(tools) && tools.length > 0) {
    payload.tools = tools;
    payload.tool_choice = toolChoice;
  }

  let toolParseRetried = false;

  for (let attempt = 0; attempt <= 1; attempt++) {
    const startMs = Date.now();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), provider.timeoutMs || 45000);

    console.log(`[AI Router] Active provider=${provider.name} model=${provider.model} purpose=${purpose}`);

    let response;
    try {
      response = await fetch(provider.url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${provider.apiKey}`,
          'Content-Type': 'application/json',
          ...(provider.headers || {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (fetchErr) {
      recordGroqUsage({
        purpose: `${purpose}${attempt > 0 ? '_retry' : ''}`,
        provider: provider.name,
        model: provider.model,
        status: fetchErr.name === 'AbortError' ? 504 : 503,
        durationMs: Date.now() - startMs,
        roomId,
      });
      throw fetchErr;
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      const errMsg = errBody.error?.message || `Provider ${provider.name} returned HTTP ${response.status}`;

      // Rule 3: NEVER auto-retry HTTP 429 or quota errors
      if (response.status === 429) {
        recordGroqUsage({
          purpose,
          provider: provider.name,
          model: provider.model,
          status: 429,
          durationMs: Date.now() - startMs,
          roomId,
        });
        const error = new Error(errMsg || 'AI rate limit reached.');
        error.status = 429;
        throw error;
      }

      if (
        response.status === 400 &&
        !toolParseRetried &&
        attempt === 0 &&
        (errMsg.includes('Failed to parse tool call arguments') || errBody.error?.code === 'tool_use_failed')
      ) {
        recordGroqUsage({
          purpose: `${purpose}_malformed_tool`,
          provider: provider.name,
          model: provider.model,
          status: 400,
          durationMs: Date.now() - startMs,
          roomId,
        });
        toolParseRetried = true;
        payload.temperature = 0.2;
        console.warn(`[AI Agent] ${provider.name} malformed tool JSON detected, retrying once with temperature 0.2...`);
        continue;
      }

      recordGroqUsage({
        purpose,
        provider: provider.name,
        model: provider.model,
        status: response.status,
        durationMs: Date.now() - startMs,
        roomId,
      });
      const error = new Error(errMsg);
      error.status = response.status;
      throw error;
    }

    const data = stream
      ? await consumeOpenAiSseStream(response, onToken)
      : await response.json();
    const choice = data?.choices?.[0];
    const msg = choice?.message;
    const hasToolCalls = Array.isArray(msg?.tool_calls) && msg.tool_calls.length > 0;
    const hasText = Boolean(msg?.content && String(msg.content).trim());
    if (!choice || (!hasToolCalls && !hasText && choice.finish_reason === 'length')) {
      recordGroqUsage({
        purpose,
        provider: provider.name,
        model: data?.model || provider.model,
        usage: data?.usage || null,
        status: 502,
        durationMs: Date.now() - startMs,
        roomId,
      });
      const emptyErr = new Error(`Provider ${provider.name} returned empty output (finish_reason=${choice?.finish_reason || 'none'}).`);
      emptyErr.status = 502;
      emptyErr.emptyResponse = true;
      throw emptyErr;
    }

    data._recordedUsage = recordGroqUsage({
      purpose,
      provider: provider.name,
      model: data?.model || provider.model,
      usage: data?.usage || null,
      status: 200,
      durationMs: Date.now() - startMs,
      roomId,
    });
    data._provider = provider.name;
    return data;
  }
}

/**
 * Try providers in priority order starting from startIndex (0 = primary, 1 = secondary).
 * Automatically falls back to secondary on rate limits, quota errors, timeouts, or provider failures.
 */
async function callWithFallback(providers, startIndex, messages, options) {
  let lastError = null;
  for (let idx = startIndex; idx < providers.length; idx++) {
    const provider = providers[idx];
    let emittedAny = false;
    const wrappedOptions = options?.stream && typeof options?.onToken === 'function'
      ? {
          ...options,
          onToken: (tok) => {
            emittedAny = true;
            options.onToken(tok);
          },
        }
      : options;
    try {
      const data = await callProvider(provider, messages, wrappedOptions);
      return { data, providerIndex: idx, fallbackUsed: idx > startIndex };
    } catch (err) {
      lastError = err;
      const hasNext = idx + 1 < providers.length;
      if (hasNext && !emittedAny && shouldFallbackOnError(err)) {
        const nextProvider = providers[idx + 1];
        usageTracker.fallbackCount += 1;
        console.warn(
          `[AI Fallback] Provider ${provider.name} (${provider.model}) failed (status=${err.status || err.name || 'ERR'}, reason="${err.message}"). Switching to ${nextProvider.name} (${nextProvider.model}).`
        );
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

/**
 * POST /api/ai/chat
 * AI Agent with tool-calling support via Groq API
 */
router.post('/chat', async (req, res) => {
  const wantsStream = Boolean(req.body?.stream) || String(req.headers.accept || '').includes('text/event-stream');
  let sseStarted = false;
  const startSse = () => {
    if (sseStarted) return;
    sseStarted = true;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
  };
  const sendSse = (event, data) => {
    if (!sseStarted) startSse();
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.flush?.();
  };
  const sendPayload = (payload) => {
    if (!wantsStream) return res.json(payload);
    startSse();
    if (payload?.message?.content) {
      sendSse('delta', { content: payload.message.content });
    }
    sendSse('done', payload);
    return res.end();
  };

  try {
    const { messages, roomId, fileTree: clientFileTree, taskPlan: clientTaskPlan } = req.body;

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Messages array is required.' });
    }

    const providers = getConfiguredProviders();
    const model = providers[0]?.model || DEFAULT_MODEL;

    // Get the room's file tree for tool execution
    // Priority 1: Client-provided fileTree snapshot from authorized active editor session
    // Priority 2: Server-side in-memory fileTrees (verified room membership/token)
    let fileTree = null;
    if (clientFileTree && typeof clientFileTree === 'object' && Object.keys(clientFileTree).length > 0) {
      fileTree = clientFileTree;
    } else if (roomId && typeof roomId === 'string') {
      try {
        const { fileTrees, rooms, verifyAdminToken } = require('../server');
        const room = rooms && rooms.get(roomId);
        const authHeader = req.headers['authorization'];
        const clientAdminToken = req.body.adminToken || (authHeader && authHeader.replace(/^Bearer\s+/i, ''));

        // If the room has protected admin credentials, enforce verification
        if (room && room.adminToken && clientAdminToken) {
          if (verifyAdminToken(clientAdminToken, room.adminToken)) {
            fileTree = fileTrees?.get(roomId);
          } else {
            return res.status(403).json({ error: 'Access denied: Invalid credentials for room.' });
          }
        } else if (fileTrees && fileTrees.has(roomId)) {
          fileTree = fileTrees.get(roomId);
        }
      } catch (e) {
        console.warn('[AI Agent] Could not access server fileTrees:', e.message);
      }
    }

    // Format conversation history
    const sanitizedMessages = messages
      .filter(m => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
      .map(m => ({
        role: m.role,
        content: m.content.trim(),
      }));

    if (sanitizedMessages.length === 0) {
      return res.status(400).json({ error: 'At least one valid message is required.' });
    }

    const hasProjectContext = Boolean(fileTree && Object.keys(fileTree).length > 0);
    let activeTaskPlan = clientTaskPlan || null;
    const lastUserText = [...sanitizedMessages].reverse().find(m => m.role === 'user')?.content || '';

    // Rule 1 & Rule 4: Execute purely deterministic tasks and completed-step guards with 0 Groq tokens
    const deterministicResult = tryDeterministicResponse({
      lastUserText,
      hasProjectContext,
      fileTree,
      activeTaskPlan,
      roomId,
    });
    if (deterministicResult) {
      usageTracker.deterministicBypassCount += 1;
      console.log(`[Groq Usage] deterministic bypass reason=${deterministicResult.reason} in=0 out=0 total=0`);
      return sendPayload({
        success: true,
        message: {
          role: 'assistant',
          content: deterministicResult.content,
        },
        model: 'deterministic-local',
        toolCalls: deterministicResult.toolCalls,
        testResults: deterministicResult.testResults,
        taskPlan: deterministicResult.taskPlan || activeTaskPlan || undefined,
        usage: {
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          deterministic: true,
          reason: deterministicResult.reason,
        },
      });
    }

    if (providers.length === 0) {
      return res.status(500).json({
        error: 'CollabCode AI is not configured on the server. Please set API credentials in the server environment.',
      });
    }

    const explicitRegenerate = /\b(regenerate|redo|re-run|rerun|retry|again|force)\b/i.test(lastUserText);
    const dedupeKey = computeRequestDedupeKey({
      roomId,
      model,
      messages: sanitizedMessages,
      fileTree,
      taskPlan: activeTaskPlan,
    });

    if (!explicitRegenerate) {
      const cached = recentResponseCache.get(dedupeKey);
      if (cached && (Date.now() - cached.timestamp) < DEDUPE_CACHE_TTL_MS) {
        usageTracker.dedupedCount += 1;
        console.log(`[Groq Usage] cache dedupe hit key=${dedupeKey.slice(0, 10)} in=0 out=0 total=0`);
        return sendPayload({
          ...cached.payload,
          usage: {
            calls: 0,
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            deterministic: false,
            deduped: true,
          },
        });
      }

      if (inFlightRequests.has(dedupeKey)) {
        usageTracker.dedupedCount += 1;
        console.log(`[Groq Usage] in-flight dedupe wait key=${dedupeKey.slice(0, 10)}`);
        const sharedPayload = await inFlightRequests.get(dedupeKey);
        return sendPayload({
          ...sharedPayload,
          usage: {
            calls: 0,
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            deterministic: false,
            deduped: true,
          },
        });
      }
    }

    if (wantsStream) {
      startSse();
    }

    let streamedAnyToken = false;
    const executeAgentTurn = async () => {
      const snapshot = hasProjectContext
        ? buildCompactFileSnapshot(fileTree, lastUserText, activeTaskPlan)
        : { text: '', allFilesComplete: false };
      const selectedTools = selectToolsForRequest(hasProjectContext, activeTaskPlan, sanitizedMessages, fileTree, {
        allFilesComplete: snapshot.allFilesComplete,
      });
      const toolsEnabled = Array.isArray(selectedTools) && selectedTools.length > 0;

      let systemContent = toolsEnabled ? SYSTEM_PROMPT : GENERAL_SYSTEM_PROMPT;
      if (snapshot.text) {
        systemContent += snapshot.text;
      }

      if (activeTaskPlan) {
        const planLines = (activeTaskPlan.steps || [])
          .map(s => `${s.id} [${s.status}]: ${s.title}${Array.isArray(s.targetFiles) && s.targetFiles.length ? ` (${s.targetFiles.join(', ')})` : ''}`)
          .join('; ');
        systemContent += `\n\nACTIVE TASK PLAN "${activeTaskPlan.title}" (status=${activeTaskPlan.status}): ${planLines}. Execute only the next pending/in_progress step and do NOT repeat completed steps.`;
      }

      // Rule 2: Strictly bound history window (last 2 turns for active step execution, 4 otherwise)
      const historyLimit = activeTaskPlan ? 2 : 4;
      const boundedHistory = sanitizedMessages.slice(-historyLimit).map((m, idx, arr) => {
        const isLast = idx === arr.length - 1;
        if (isLast) return m;
        const limit = m.role === 'assistant' ? 350 : 700;
        if (m.content.length > limit) {
          return { role: m.role, content: m.content.slice(0, limit) + '\n... [truncated]' };
        }
        return m;
      });

      const conversationMessages = [
        { role: 'system', content: systemContent },
        ...boundedHistory,
      ];

      // Multi-turn tool execution loop
      const toolCallsLog = [];
      const toolObservations = [];
      let activeProposal = null;
      let activeTestPlan = null;
      let activeTestResults = null;
      let planCreatedThisTurn = false;
      let finalContent = null;
      let lastData = null;
      let iteration = 0;
      let activeProviderIndex = 0;
      const requestUsage = { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      const reqMaxTokens = !toolsEnabled ? 900 : (activeTaskPlan ? 1600 : 1300);

      while (iteration < MAX_TOOL_ITERATIONS) {
        if (iteration > 0) {
          await new Promise(r => setTimeout(r, 250));
        }
        iteration++;

        const purpose = iteration === 1
          ? (activeTaskPlan ? 'agent_plan_step' : (toolsEnabled ? 'agent_chat' : 'general_chat'))
          : `agent_tool_turn_${iteration}`;

        const fallbackResult = await callWithFallback(providers, activeProviderIndex, conversationMessages, {
          tools: toolsEnabled ? selectedTools : null,
          toolChoice: 'auto',
          maxTokens: reqMaxTokens,
          purpose,
          roomId,
          stream: wantsStream,
          onToken: wantsStream
            ? (tok) => {
                streamedAnyToken = true;
                sendSse('delta', { content: tok });
              }
            : null,
        });
        activeProviderIndex = fallbackResult.providerIndex;
        const data = fallbackResult.data;
        lastData = data;
        if (data._recordedUsage) {
          requestUsage.calls += 1;
          requestUsage.inputTokens += data._recordedUsage.inputTokens;
          requestUsage.outputTokens += data._recordedUsage.outputTokens;
          requestUsage.totalTokens += data._recordedUsage.totalTokens;
        }

        const choice = data.choices?.[0];
        if (!choice) {
          const noChoiceErr = new Error('No response choice returned from AI service.');
          noChoiceErr.status = 502;
          throw noChoiceErr;
        }

        const message = choice.message;

        // If the LLM wants to call tools
        if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
          if (!toolsEnabled) {
            finalContent = message.content?.trim() || 'Please open or attach a project workspace to inspect or edit files.';
            break;
          }

          conversationMessages.push({
            role: 'assistant',
            content: message.content || null,
            tool_calls: message.tool_calls,
          });

          for (const toolCall of message.tool_calls) {
            const toolName = toolCall.function?.name;
            let toolArgs = {};
            let parseError = null;

            try {
              toolArgs = JSON.parse(toolCall.function?.arguments || '{}');
            } catch (err) {
              parseError = err.message || 'Malformed JSON arguments';
            }

            let toolResult;
            if (parseError) {
              toolResult = {
                success: false,
                error: `Invalid JSON arguments for tool "${toolName}": ${parseError}. Please retry with valid JSON.`,
              };
            } else if (
              planCreatedThisTurn &&
              (toolName === 'propose_file_edit' || toolName === 'propose_file_changes' || toolName === 'update_task_step')
            ) {
              toolResult = {
                success: false,
                error: 'Execution plan was just created and awaits explicit user approval before modifying files or executing steps.',
              };
            } else {
              console.log(`[AI Agent] Tool call #${iteration}: ${toolName}(${JSON.stringify(toolArgs)})`);
              toolResult = executeTool(toolName, toolArgs, fileTree, roomId, {
                activeTaskPlan,
                activeProposal,
              });
            }

            if (toolResult && toolResult.proposal) {
              activeProposal = toolResult.proposal;
            }
            if (toolResult && toolResult.testPlan) {
              activeTestPlan = toolResult.testPlan;
            }
            if (toolResult && toolResult.testResults) {
              activeTestResults = toolResult.testResults;
            }
            if (toolResult && toolResult.taskPlan) {
              activeTaskPlan = toolResult.taskPlan;
              if (toolName === 'create_task_plan') {
                planCreatedThisTurn = true;
              }
            }

            toolCallsLog.push({
              tool: toolName,
              args: toolArgs,
              success: toolResult.success !== false,
            });
            toolObservations.push(`${toolName}: ${toolResult.message || toolResult.error || (toolResult.success ? 'ok' : 'failed')}`);

            const llmToolResult = summarizeToolResultForLlm(toolName, toolResult);
            conversationMessages.push({
              role: 'tool',
              tool_call_id: toolCall.id,
              content: JSON.stringify(llmToolResult),
            });
          }

          // Rule 4: Break immediately on terminal artifacts to eliminate redundant 2nd-turn LLM narration calls
          if (planCreatedThisTurn && activeTaskPlan) {
            break;
          }
          if (activeProposal) {
            if (activeTaskPlan && !toolCallsLog.some(t => t.tool === 'update_task_step')) {
              const targetPaths = new Set((activeProposal.changes || []).map(c => c.path));
              const stepMatch = (activeTaskPlan.steps || []).find(
                s =>
                  (s.status === 'pending' || s.status === 'in_progress') &&
                  s.actionType !== 'test' &&
                  s.actionType !== 'verify' &&
                  Array.isArray(s.targetFiles) &&
                  s.targetFiles.some(tf => targetPaths.has(tf))
              ) || (activeTaskPlan.steps || []).find(s => s.status === 'pending' && s.actionType !== 'test' && s.actionType !== 'verify');
              if (stepMatch && stepMatch.status !== 'in_progress') {
                try {
                  activeTaskPlan = updatePlanStep(activeTaskPlan, stepMatch.id, {
                    status: 'in_progress',
                    outputSummary: 'Proposed changes prepared for review.',
                  });
                } catch {}
              }
            }
            break;
          }
          if (activeTestResults) {
            break;
          }
          if (activeTestPlan && !(/\brun\b/i.test(lastUserText) && /\btests?\b/i.test(lastUserText))) {
            break;
          }

          continue;
        }

        // No tool calls — final text response from model
        finalContent = message.content?.trim() || message.reasoning?.trim() || 'No answer generated.';
        break;
      }

      // Auto-complete a non-modifying inspect step if inspect tools ran without explicit step update
      if (
        activeTaskPlan &&
        !planCreatedThisTurn &&
        !activeProposal &&
        !['awaiting_user_approval', 'rejected', 'cancelled', 'completed'].includes(activeTaskPlan.status) &&
        toolCallsLog.some(t => ['read_file', 'list_files', 'search_code', 'diagnose_code'].includes(t.tool) && t.success) &&
        !toolCallsLog.some(t => t.tool === 'update_task_step')
      ) {
        const nextInspectStep = (activeTaskPlan.steps || []).find(
          s => (s.status === 'pending' || s.status === 'in_progress') && s.actionType === 'inspect'
        );
        if (nextInspectStep) {
          try {
            activeTaskPlan = updatePlanStep(activeTaskPlan, nextInspectStep.id, {
              status: 'completed',
              outputSummary: 'Project files inspected successfully.',
            });
          } catch {}
        }
      }

      if (!finalContent) {
        if (activeProposal) {
          const changeDetails = activeProposal.changes
            .map(c => `\`${c.path}\` (+${c.stats?.additions || 0}/-${c.stats?.deletions || 0})`)
            .join(', ');
          finalContent = `Prepared proposed changes for ${changeDetails}. Review the Diff Preview below and click **Approve** to apply them (or **Reject** to leave files unchanged).`;
        } else if (activeTaskPlan && planCreatedThisTurn) {
          const stepList = (activeTaskPlan.steps || [])
            .map(s => `- **${s.id}**: ${s.title}`)
            .join('\n');
          finalContent = `Execution plan **"${activeTaskPlan.title}"** is ready:\n${stepList}\n\nClick **Approve Plan & Begin** to start execution.`;
        } else if (activeTestResults) {
          finalContent = formatTestResultsMarkdown(activeTestResults);
        } else if (activeTestPlan) {
          finalContent = `Generated a test plan with **${activeTestPlan.summary?.total || 0}** test case(s).`;
        } else if (toolObservations.length > 0) {
          // Rule 1 & 4: Deterministic formatting of completed tool outputs (never spend an extra LLM call)
          finalContent = `Completed tool inspection:\n${toolObservations.map(obs => `- ${obs}`).join('\n')}`;
        } else {
          finalContent = 'Task completed successfully.';
        }
      }

      // Fallback: extract JSON proposal block if model returned code block instead of tool call
      if (!activeProposal && !planCreatedThisTurn && finalContent && hasProjectContext) {
        const jsonMatch = finalContent.match(/```(?:json)?\s*(\{\s*"path"\s*:\s*"[^"]+".*?\})\s*```/s);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[1]);
            if (parsed.path && typeof parsed.content === 'string') {
              const fallbackRes = executeTool('propose_file_edit', parsed, fileTree, roomId);
              if (fallbackRes.proposal) {
                activeProposal = fallbackRes.proposal;
              }
            }
          } catch {}
        }
      }

      return {
        success: true,
        message: {
          role: 'assistant',
          content: finalContent,
        },
        model: 'CollabCode AI',
        toolCalls: toolCallsLog.length > 0 ? toolCallsLog : undefined,
        proposal: activeProposal || undefined,
        testPlan: activeTestPlan || undefined,
        testResults: activeTestResults || undefined,
        taskPlan: activeTaskPlan || undefined,
        usage: {
          ...requestUsage,
          deterministic: false,
          deduped: false,
        },
      };
    };

    const runPromise = executeAgentTurn();
    inFlightRequests.set(dedupeKey, runPromise);

    try {
      const responsePayload = await runPromise;
      recentResponseCache.set(dedupeKey, { timestamp: Date.now(), payload: responsePayload });
      if (recentResponseCache.size > 30) {
        const oldestKey = recentResponseCache.keys().next().value;
        recentResponseCache.delete(oldestKey);
      }
      if (wantsStream) {
        if (!streamedAnyToken && responsePayload?.message?.content) {
          sendSse('delta', { content: responsePayload.message.content });
        }
        sendSse('done', responsePayload);
        return res.end();
      }
      return res.json(responsePayload);
    } finally {
      inFlightRequests.delete(dedupeKey);
    }
  } catch (error) {
    const sendErr = (status, errMsg) => {
      if (wantsStream) {
        sendSse('error', { error: errMsg, status });
        return res.end();
      }
      return res.status(status).json({ error: errMsg });
    };

    if (error.name === 'AbortError') {
      console.error('[AI Agent] AI provider request timed out.');
      return sendErr(504, 'Network timeout: CollabCode AI request timed out. Please try again.');
    }

    console.error('[AI Agent] Error:', error.message);

    if (error.status === 401) {
      return sendErr(401, 'Authentication failure: Invalid AI service credentials in server configuration.');
    }
    if (error.status === 404) {
      return sendErr(404, 'AI service model was not found or is currently unavailable.');
    }
    if (error.status === 429) {
      return sendErr(429, 'Rate limit exceeded: CollabCode AI is temporarily busy. Please wait a moment before sending another message.');
    }
    if (error.status === 400) {
      return sendErr(400, `Bad request to CollabCode AI: ${error.message}`);
    }
    if (error.status >= 500) {
      return sendErr(502, 'CollabCode AI service error: The AI service is experiencing issues. Please try again.');
    }

    const isNetworkError = error.code === 'ENOTFOUND' || error.cause?.code === 'ENOTFOUND' || error.message.includes('fetch failed');
    return sendErr(
      isNetworkError ? 503 : 500,
      isNetworkError
        ? 'Network error: Backend could not reach CollabCode AI service. Please check server internet connectivity.'
        : 'An internal error occurred while communicating with CollabCode AI.'
    );
  }
});

/**
 * POST /api/ai/plan/decision
 * Handle user decision on a task execution plan: 'approve', 'reject', or 'modify'
 */
router.post('/plan/decision', (req, res) => {
  try {
    const { plan, action, options } = req.body || {};

    if (!plan || typeof plan !== 'object') {
      return res.status(400).json({ error: 'Valid plan object is required.' });
    }
    if (!['approve', 'reject', 'modify'].includes(action)) {
      return res.status(400).json({ error: 'Invalid action. Must be "approve", "reject", or "modify".' });
    }

    const updatedPlan = handlePlanUserDecision(plan, action, options || {});
    return res.json({
      success: true,
      action,
      plan: updatedPlan,
    });
  } catch (err) {
    console.error('[AI Agent] Plan decision error:', err);
    return res.status(400).json({ error: err.message || 'Failed to process plan decision.' });
  }
});

/**
 * POST /api/ai/plan/control
 * Control active plan execution: 'pause', 'resume', or 'cancel'
 */
router.post('/plan/control', (req, res) => {
  try {
    const { plan, action, reason } = req.body || {};

    if (!plan || typeof plan !== 'object') {
      return res.status(400).json({ error: 'Valid plan object is required.' });
    }
    if (!['pause', 'resume', 'cancel'].includes(action)) {
      return res.status(400).json({ error: 'Invalid control action. Must be "pause", "resume", or "cancel".' });
    }

    const updatedPlan = controlPlanExecution(plan, action, reason || '');
    return res.json({
      success: true,
      action,
      plan: updatedPlan,
    });
  } catch (err) {
    console.error('[AI Agent] Plan control error:', err);
    return res.status(400).json({ error: err.message || 'Failed to control plan execution.' });
  }
});

/**
 * POST /api/ai/proposal/apply
 * Apply an approved proposal after verifying concurrency and integrity
 */
router.post('/proposal/apply', (req, res) => {
  try {
    const { proposalId, fileTree } = req.body || {};

    if (!proposalId || typeof proposalId !== 'string') {
      return res.status(400).json({ error: 'proposalId is required.' });
    }

    const result = applyProposal(proposalId, { currentFileTree: fileTree || {} });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({
      success: true,
      proposalId: result.proposalId,
      appliedChanges: result.appliedChanges,
    });
  } catch (err) {
    console.error('[AI Agent] Proposal apply error:', err);
    return res.status(500).json({ error: err.message || 'Failed to apply proposal.' });
  }
});

/**
 * POST /api/ai/proposal/reject
 * Reject a proposal, leaving all files untouched
 */
router.post('/proposal/reject', (req, res) => {
  try {
    const { proposalId } = req.body || {};

    if (!proposalId || typeof proposalId !== 'string') {
      return res.status(400).json({ error: 'proposalId is required.' });
    }

    const result = rejectProposal(proposalId);

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({
      success: true,
      proposalId: result.proposalId,
      message: result.message,
    });
  } catch (err) {
    console.error('[AI Agent] Proposal reject error:', err);
    return res.status(500).json({ error: err.message || 'Failed to reject proposal.' });
  }
});

router._testHelpers = {
  getConfiguredProviders,
  callWithFallback,
  shouldFallbackOnError,
  getUsageSummary,
};

module.exports = router;
