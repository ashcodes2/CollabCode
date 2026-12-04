/**
 * Vercel Serverless Function: /api/ai/chat
 *
 * AI Agent with tool-calling support via Groq API.
 * Runs in isolated serverless execution environment.
 * Tools operate strictly within the user's active clientFileTree.
 */

import crypto from 'crypto';
import { diagnoseProject } from './diagnostic.js';
import { generateTestPlan, runProjectTests, analyzeRuntimeTestFailure } from './testEngine.js';
import { createExecutionPlan, updatePlanStep } from './taskExecutionEngine.js';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-oss-120b';
const PRIMARY_OPENROUTER_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const MAX_TOOL_ITERATIONS = 4;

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
        'HTTP-Referer': (process.env.OPENROUTER_REFERER || 'https://collabcode-editor.vercel.app').trim(),
        'X-Title': 'CollabCode AI',
      },
      timeoutMs: 35000,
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
      timeoutMs: 35000,
    });
  }
  return providers;
}

// ─── Security Rules ────────────────────────────────────────────────────────

const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.vercel', '.next',
  '.cache', 'coverage', '.nyc_output', '__pycache__', '.svn',
  '.github', '.vscode', '.idea',
]);

const SENSITIVE_PATTERNS = [
  /^\.env(\..+)?$/i,
  /\.(pem|key|crt|pfx|p12|keystore)$/i,
  /^(id_rsa|id_ed25519|id_dsa|id_ecdsa)(\.pub)?$/i,
  /^credentials(\.json|\.ini|\.yaml|\.yml)?$/i,
  /^secrets?(\.json|\.ini|\.yaml|\.yml)?$/i,
];

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.svg',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.mp3', '.mp4', '.avi', '.mov', '.webm', '.ogg',
  '.zip', '.tar', '.gz', '.rar', '.7z',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx',
  '.exe', '.dll', '.so', '.dylib', '.wasm',
]);

function sanitizePath(raw) {
  if (typeof raw !== 'string') return { valid: false, error: 'Path must be a string.' };
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
    if (decoded.includes('%')) decoded = decodeURIComponent(decoded);
  } catch {
    return { valid: false, error: 'Access denied: Malformed path encoding.' };
  }
  const norm = decoded.replace(/\\/g, '/').trim();
  if (
    norm.includes('..') ||
    norm.startsWith('/') ||
    /^[a-zA-Z]:/.test(norm) ||
    norm.includes('\0') ||
    norm.includes('://')
  ) {
    return { valid: false, error: 'Access denied: Path traversal outside project boundary is strictly prohibited.' };
  }
  const clean = norm.replace(/^\/+/, '');
  if (!clean || clean.length > 255) return { valid: false, error: 'Invalid path length.' };
  return { valid: true, path: clean };
}

function isSensitive(filePath) {
  if (!filePath) return true;
  const parts = filePath.replace(/\\/g, '/').split('/');
  const fn = parts[parts.length - 1];
  for (const part of parts) {
    if (EXCLUDED_DIRS.has(part.toLowerCase())) return true;
    if (part.startsWith('.') && (part === '.git' || part.startsWith('.env') || EXCLUDED_DIRS.has(part.toLowerCase()))) return true;
  }
  for (const pat of SENSITIVE_PATTERNS) {
    if (pat.test(fn)) return true;
  }
  return false;
}

function isBinary(p) {
  const ext = (p.match(/\.[^.]+$/) || [''])[0].toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

const ALLOWED_CODE_EXTENSIONS = new Set([
  '.html', '.htm',
  '.css',
  '.js', '.jsx', '.mjs', '.cjs',
  '.ts', '.tsx',
  '.json',
  '.svg',
]);

function getLanguageFromExt(fp) {
  const ext = (fp.match(/\.[^.]+$/) || [''])[0].toLowerCase();
  switch (ext) {
    case '.html':
    case '.htm':
    case '.svg':
      return 'html';
    case '.css':
      return 'css';
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.jsx':
      return 'jsx';
    case '.ts':
      return 'typescript';
    case '.tsx':
      return 'tsx';
    case '.json':
      return 'json';
    default:
      return 'plaintext';
  }
}

function computeLineDiff(oldStr = '', newStr = '') {
  if (oldStr === newStr) {
    const lines = (oldStr || '').split('\n').map((text, idx) => ({
      type: 'unchanged',
      text,
      originalLine: idx + 1,
      proposedLine: idx + 1,
    }));
    return { lines, additions: 0, deletions: 0, unifiedText: lines.map(l => ` ${l.text}`).join('\n') };
  }
  if (!oldStr && newStr) {
    const lines = newStr.split('\n').map((text, idx) => ({ type: 'added', text, proposedLine: idx + 1 }));
    return { lines, additions: lines.length, deletions: 0, unifiedText: lines.map(l => `+${l.text}`).join('\n') };
  }
  if (oldStr && !newStr) {
    const lines = oldStr.split('\n').map((text, idx) => ({ type: 'deleted', text, originalLine: idx + 1 }));
    return { lines, additions: 0, deletions: lines.length, unifiedText: lines.map(l => `-${l.text}`).join('\n') };
  }

  const oldLines = oldStr.split('\n');
  const newLines = newStr.split('\n');
  const m = oldLines.length;
  const n = newLines.length;

  if (m * n > 4000000) {
    const lines = [
      ...oldLines.map((t, idx) => ({ type: 'deleted', text: t, originalLine: idx + 1 })),
      ...newLines.map((t, idx) => ({ type: 'added', text: t, proposedLine: idx + 1 })),
    ];
    return {
      lines,
      additions: newLines.length,
      deletions: oldLines.length,
      unifiedText: lines.map(d => (d.type === 'added' ? `+${d.text}` : `-${d.text}`)).join('\n'),
    };
  }

  const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      if (oldLines[i] === newLines[j]) dp[i + 1][j + 1] = dp[i][j] + 1;
      else dp[i + 1][j + 1] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let i = m;
  let j = n;
  const diff = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      diff.unshift({ type: 'unchanged', text: oldLines[i - 1], originalLine: i, proposedLine: j });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      diff.unshift({ type: 'added', text: newLines[j - 1], proposedLine: j });
      j--;
    } else {
      diff.unshift({ type: 'deleted', text: oldLines[i - 1], originalLine: i });
      i--;
    }
  }

  return {
    lines: diff,
    additions: diff.filter(d => d.type === 'added').length,
    deletions: diff.filter(d => d.type === 'deleted').length,
    unifiedText: diff.map(d => (d.type === 'added' ? `+${d.text}` : d.type === 'deleted' ? `-${d.text}` : ` ${d.text}`)).join('\n'),
  };
}

function createProposalPayload(items, fileTree = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return { success: false, error: 'No file changes provided for proposal.' };
  }
  const validatedChanges = [];
  for (const item of items) {
    const s = sanitizePath(item?.path);
    if (!s.valid) return { success: false, error: `Invalid change for "${item?.path}": ${s.error}` };
    const fp = s.path;
    if (isSensitive(fp)) return { success: false, error: `Access denied: "${fp}" is protected.` };
    const ext = (fp.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (!ext || !ALLOWED_CODE_EXTENSIONS.has(ext)) {
      return { success: false, error: `Unsupported file type "${ext}": Only HTML, CSS, and JavaScript files are editable.` };
    }
    if (typeof item.content !== 'string' || item.content.length > 100 * 1024) {
      return { success: false, error: 'File content must be a string under 100KB.' };
    }
    const existingNode = fileTree ? fileTree[fp] : null;
    const isNew = !existingNode;
    const originalContent = existingNode ? (existingNode.value ?? existingNode.content ?? '') : '';
    const originalHash = crypto.createHash('sha256').update(originalContent).digest('hex');
    const diff = computeLineDiff(originalContent, item.content);

    validatedChanges.push({
      path: fp,
      action: isNew ? 'create' : 'modify',
      language: existingNode?.language || getLanguageFromExt(fp),
      originalContent,
      proposedContent: item.content,
      explanation: typeof item.explanation === 'string' ? item.explanation.trim() : '',
      diff: diff.lines,
      unifiedText: diff.unifiedText,
      stats: { additions: diff.additions, deletions: diff.deletions },
      originalHash,
    });
  }

  const now = Date.now();
  return {
    success: true,
    proposal: {
      proposalId: 'prop_' + crypto.randomBytes(16).toString('hex'),
      createdAt: now,
      expiresAt: now + 15 * 60 * 1000,
      roomId: null,
      status: 'pending',
      changes: validatedChanges,
    },
  };
}

// ─── Tool Definitions & Execution ──────────────────────────────────────────

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List all files and folders in the current collaborative project. Returns the full project file tree with file paths and types.',
      parameters: {
        type: 'object',
        properties: {
          directory: { type: 'string', description: 'Optional subdirectory path to list files from. Leave empty to list the entire project.' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read the full content of a specific file from the collaborative project.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'The file path to read (e.g. "index.html", "style.css").' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: 'Search for a keyword, function name, variable, or text pattern across all files in the project.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search term to look for across all project files.' },
          file_pattern: { type: 'string', description: 'Optional file extension filter (e.g. ".js", ".css").' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_file_edit',
      description:
        'Propose creating a new file or modifying an existing file in the active project. ' +
        'Generates a diff preview requiring user approval before any file is modified. Only HTML, CSS, and JS files are editable.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to edit or create (e.g. "index.html", "style.css", "script.js").' },
          content: { type: 'string', description: 'Complete updated or new file content.' },
          explanation: { type: 'string', description: 'Brief summary of what was added or modified.' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_file_changes',
      description:
        'Propose changes to multiple files at once. Generates diff previews requiring user approval before applying.',
      parameters: {
        type: 'object',
        properties: {
          changes: {
            type: 'array',
            description: 'Array of file edits or creations.',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: 'File path to create or edit.' },
                content: { type: 'string', description: 'Complete updated or new file content.' },
                explanation: { type: 'string', description: 'Summary of changes for this file.' },
              },
              required: ['path', 'content'],
            },
          },
        },
        required: ['changes'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'diagnose_code',
      description:
        'Run deep static diagnostics across HTML, CSS, and JavaScript project files. ' +
        'Detects syntax errors, missing DOM IDs/selectors across files, script execution timing issues (e.g. head scripts without defer), ' +
        'broken <script src> or <link rel="stylesheet"> references, incorrect event names (e.g. onclick in addEventListener), ' +
        'and common logical bugs like string concatenation counters. ' +
        'Can also diagnose specific browser console error messages provided by the user.',
      parameters: {
        type: 'object',
        properties: {
          error_message: {
            type: 'string',
            description: 'Optional browser console error message (e.g. "Cannot read properties of null (reading \'addEventListener\')") to analyze.',
          },
          target_file: {
            type: 'string',
            description: 'Optional specific file to focus analysis on (e.g. "script.js").',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_test_plan',
      description:
        'Inspect project files to create a structured test plan and test cases for HTML, CSS, and JavaScript. ' +
        'Generates test cases across normal scenarios, edge cases, and invalid inputs with expected results, ' +
        'identifies missing test scenarios and missing validation rules (e.g. empty input validation, division by zero, counter concatenation bugs), ' +
        'and provides step-by-step testing instructions.',
      parameters: {
        type: 'object',
        properties: {
          feature: {
            type: 'string',
            description: 'Optional specific feature or component to test (e.g. "login", "counter", "calculator", "all").',
          },
          target_file: {
            type: 'string',
            description: 'Optional file path to focus test generation on (e.g. "index.html", "script.js").',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_project_tests',
      description:
        'Run safe automated testing and contract validation across project HTML, CSS, and JavaScript without executing untrusted code on the backend. ' +
        'Returns structured test results with Passed, Failed, and Not Tested statuses, expected vs actual values, and plain-language error explanations. ' +
        'Never claims a test passed unless verified.',
      parameters: {
        type: 'object',
        properties: {
          test_suite: {
            type: 'string',
            description: 'Optional specific suite to run (e.g. "all", "validation", "counter", "calculator").',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_runtime_test_failure',
      description:
        'Analyze a failed runtime test from the browser Live Preview. ' +
        'Evaluates actual DOM behavior, runtime JavaScript errors, and console output to determine the root cause and provide actionable fix guidance for propose_file_edit.',
      parameters: {
        type: 'object',
        properties: {
          test_id: { type: 'string', description: 'Identifier of the failed test (e.g. "TC-COUNT-001", "TC-LOGIN-003").' },
          expected: { type: 'string', description: 'The expected DOM state or user behavior.' },
          actual: { type: 'string', description: 'The actual observed DOM state or behavior in the browser preview.' },
          runtime_error: { type: 'string', description: 'Optional runtime exception or error stack captured during testing.' },
          console_logs: { type: 'array', items: { type: 'string' }, description: 'Recent browser console output.' },
          target_file: { type: 'string', description: 'The file likely containing the bug (e.g. "script.js").' },
        },
        required: ['test_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_task_plan',
      description:
        'Create a structured, ordered multi-step execution plan for complex features or development requests. ' +
        'Breaks down requests into executable steps with clear dependencies, target files, and verification criteria. ' +
        'The plan is presented to the user for explicit approval (Approve Plan, Reject Plan, or Modify Plan) before execution begins.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Concise title for the multi-step feature or task.' },
          goal: { type: 'string', description: 'Overall goal of the development task.' },
          steps: {
            type: 'array',
            description: 'Ordered sequence of steps to accomplish the goal.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Unique step identifier, e.g. "STEP-1", "STEP-2".' },
                title: { type: 'string', description: 'Short summary of what this step does.' },
                description: { type: 'string', description: 'Detailed instructions and objectives for this step.' },
                actionType: {
                  type: 'string',
                  enum: ['inspect', 'modify_file', 'debug', 'test', 'verify'],
                  description: 'Category of action for this step.',
                },
                targetFiles: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'List of project files to create or modify (e.g. ["index.html", "script.js"]).',
                },
                dependencies: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Step IDs that must be completed before this step can begin (e.g. ["STEP-1"]).',
                },
                verificationCriteria: {
                  type: 'string',
                  description: 'Specific test or verification rule to validate that this step succeeded.',
                },
              },
              required: ['id', 'title', 'actionType', 'targetFiles'],
            },
          },
        },
        required: ['title', 'goal', 'steps'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_task_step',
      description:
        'Update the execution status of a step in the active multi-step plan. ' +
        'Used to mark steps in_progress, completed, failed, or blocked as the agent works through the approved plan.',
      parameters: {
        type: 'object',
        properties: {
          step_id: { type: 'string', description: 'The step ID being updated (e.g. "STEP-1").' },
          status: {
            type: 'string',
            enum: ['in_progress', 'completed', 'failed', 'blocked', 'skipped'],
            description: 'The updated status of the step.',
          },
          summary: { type: 'string', description: 'Summary of the action taken and result.' },
          error_details: { type: 'string', description: 'Optional error description if the step failed.' },
        },
        required: ['step_id', 'status', 'summary'],
      },
    },
  },
];

function executeTool(name, args, fileTree, context = {}) {
  if (!fileTree || typeof fileTree !== 'object') {
    return { success: false, error: 'No project files available.' };
  }

  if (name === 'list_files') {
    let dir = '';
    if (args.directory) {
      const s = sanitizePath(args.directory);
      if (!s.valid) return { success: false, error: s.error };
      dir = s.path.replace(/^\/+|\/+$/g, '');
    }
    const entries = [];
    for (const [fp, node] of Object.entries(fileTree)) {
      if (isSensitive(fp)) continue;
      if (dir && !fp.startsWith(dir + '/') && fp !== dir) continue;
      entries.push({ path: fp, type: node.type || 'file', name: node.name || fp.split('/').pop(), language: node.language || 'plaintext' });
    }
    entries.sort((a, b) => {
      if (a.type === 'folder' && b.type !== 'folder') return -1;
      if (a.type !== 'folder' && b.type === 'folder') return 1;
      return a.path.localeCompare(b.path);
    });
    return { success: true, message: `Found ${entries.length} file(s).`, files: entries };
  }

  if (name === 'read_file') {
    const raw = args.path;
    if (!raw || typeof raw !== 'string') return { success: false, error: 'No file path provided.' };
    const s = sanitizePath(raw);
    if (!s.valid) return { success: false, error: s.error };
    const fp = s.path;
    if (isSensitive(fp)) return { success: false, error: `Access denied: "${fp}" is a protected file.` };
    if (isBinary(fp)) return { success: false, error: `Cannot read "${fp}": binary file.` };
    let node = fileTree[fp];
    if (!node) {
      const lower = fp.toLowerCase();
      for (const [k, v] of Object.entries(fileTree)) {
        if (k.toLowerCase() === lower && !isSensitive(k)) { node = v; break; }
      }
    }
    if (!node) return { success: false, error: `File "${fp}" not found in the project.` };
    if (node.type === 'folder') return { success: false, error: `"${fp}" is a folder.` };
    const content = (node.value || '').slice(0, 100 * 1024);
    return { success: true, path: fp, language: node.language || 'plaintext', content, lines: content.split('\n').length };
  }

  if (name === 'search_code') {
    const query = (args.query || '').trim();
    if (!query) return { success: false, error: 'No search query provided.' };
    const pattern = (args.file_pattern || '').trim().toLowerCase();
    if (pattern && (pattern.includes('..') || pattern.includes('/') || pattern.includes('\\'))) {
      return { success: false, error: 'Access denied: Invalid file pattern.' };
    }
    const results = [];
    let searched = 0;
    for (const [fp, node] of Object.entries(fileTree)) {
      if (isSensitive(fp) || node.type === 'folder' || isBinary(fp)) continue;
      if (pattern) {
        const ext = (fp.match(/\.[^.]+$/) || [''])[0].toLowerCase();
        if (ext !== pattern && !fp.toLowerCase().endsWith(pattern)) continue;
      }
      const content = node.value || '';
      if (!content) continue;
      searched++;
      const lines = content.split('\n');
      const ql = query.toLowerCase();
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(ql)) {
          const start = Math.max(0, i - 2);
          const end = Math.min(lines.length - 1, i + 2);
          const ctx = [];
          for (let j = start; j <= end; j++) ctx.push({ line: j + 1, text: lines[j], isMatch: j === i });
          results.push({ file: fp, line: i + 1, matchText: lines[i].trim(), context: ctx });
          if (results.length >= 30) break;
        }
      }
      if (results.length >= 30) break;
    }
    return { success: true, message: `Found ${results.length} match(es) across ${searched} file(s).`, results };
  }

  if (name === 'diagnose_code') {
    const report = diagnoseProject(fileTree, {
      errorMessage: args.error_message || '',
      targetFile: args.target_file || '',
    });
    return {
      success: true,
      message: `Project diagnostics complete: Found ${report.summary.confirmedErrorCount} confirmed error(s) and ${report.summary.potentialIssueCount} potential issue(s).`,
      diagnostics: report,
    };
  }

  if (name === 'generate_test_plan') {
    const plan = generateTestPlan(fileTree, {
      feature: args.feature || '',
      targetFile: args.target_file || '',
    });
    return {
      success: true,
      message: `Generated test plan with ${plan.summary.total} test case(s) across detected features: [${plan.featuresDetected.join(', ')}]. Found ${plan.missingScenarios.length} missing test scenario/validation gap(s).`,
      testPlan: plan,
    };
  }

  if (name === 'run_project_tests') {
    const results = runProjectTests(fileTree, {
      testSuite: args.test_suite || 'all',
    });
    return {
      success: true,
      message: `Test run finished: ${results.summary.passed} Passed, ${results.summary.failed} Failed, ${results.summary.notTested} Not Tested (manual preview verification required).`,
      testResults: results,
    };
  }

  if (name === 'analyze_runtime_test_failure') {
    const analysis = analyzeRuntimeTestFailure(args);
    return {
      success: true,
      message: `Runtime failure analyzed for ${analysis.testId}: Root Cause: ${analysis.rootCause}`,
      analysis,
    };
  }

function parseJsonArrayArg(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return value;
  let current = value.trim();
  for (let i = 0; i < 2 && typeof current === 'string'; i++) {
    try {
      const parsed = JSON.parse(current);
      if (Array.isArray(parsed)) return parsed;
      current = parsed;
    } catch {
      break;
    }
  }
  return value;
}

function normalizeStringArrayField(value) {
  const parsed = parseJsonArrayArg(value);
  if (Array.isArray(parsed)) return parsed;
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function normalizeTaskSteps(rawSteps) {
  const parsed = parseJsonArrayArg(rawSteps);
  if (!Array.isArray(parsed)) return parsed;
  return parsed.map((step) => {
    if (!step || typeof step !== 'object') return step;
    return {
      ...step,
      targetFiles: normalizeStringArrayField(step.targetFiles),
      dependencies: normalizeStringArrayField(step.dependencies),
    };
  });
}

  if (name === 'create_task_plan') {
    try {
      const normalizedSteps = normalizeTaskSteps(args.steps);
      const plan = createExecutionPlan({
        title: args.title,
        goal: args.goal,
        steps: Array.isArray(normalizedSteps) ? normalizedSteps : [],
      });
      return {
        success: true,
        message: `Execution plan "${plan.title}" created with ${plan.steps.length} steps. Awaiting explicit user approval before execution begins.`,
        taskPlan: plan,
      };
    } catch (err) {
      return { success: false, error: `Failed to create execution plan: ${err.message}` };
    }
  }

  if (name === 'update_task_step') {
    try {
      if (!context?.activeTaskPlan) {
        return { success: false, error: 'No active execution plan found to update.' };
      }
      let requestedStatus = args.status;
      let summary = args.summary;
      const stepUpdates = {
        status: requestedStatus,
        outputSummary: summary,
        errorDetails: args.error_details || null,
      };
      if (context.activeProposal && context.activeProposal.status === 'pending') {
        stepUpdates.proposalId = context.activeProposal.proposalId;
        stepUpdates.proposalStatus = 'pending';
        if (requestedStatus === 'completed') {
          stepUpdates.status = 'in_progress';
          stepUpdates.outputSummary = `${summary ? `${summary} ` : ''}(Awaiting user approval of diff preview ${context.activeProposal.proposalId}.)`;
        }
      }
      const updated = updatePlanStep(context.activeTaskPlan, args.step_id, stepUpdates);
      return {
        success: true,
        message: stepUpdates.status !== requestedStatus
          ? `Step "${args.step_id}" kept in "${stepUpdates.status}" until the pending proposal is approved by the user.`
          : `Step "${args.step_id}" updated to status "${stepUpdates.status}".`,
        taskPlan: updated,
      };
    } catch (err) {
      return { success: false, error: `Failed to update task step: ${err.message}` };
    }
  }

  if (name === 'propose_file_edit') {
    if (!args.path || typeof args.content !== 'string') {
      return { success: false, error: 'Both "path" and "content" are required to propose a file edit.' };
    }
    const res = createProposalPayload([{ path: args.path, content: args.content, explanation: args.explanation || '' }], fileTree);
    if (!res.success) return { success: false, error: res.error };
    return {
      success: true,
      message: `Proposed edit for "${args.path}" created with ID ${res.proposal.proposalId}. A line-by-line diff preview has been prepared for the user. Awaiting explicit user approval before applying changes.`,
      proposal: res.proposal,
    };
  }

  if (name === 'propose_file_changes') {
    const changes = parseJsonArrayArg(args.changes);
    if (!Array.isArray(changes) || changes.length === 0) {
      return { success: false, error: 'A non-empty "changes" array is required.' };
    }
    const res = createProposalPayload(changes, fileTree);
    if (!res.success) return { success: false, error: res.error };
    const affected = res.proposal.changes.map(c => c.path).join(', ');
    return {
      success: true,
      message: `Proposed changes for [${affected}] created with ID ${res.proposal.proposalId}. A line-by-line diff preview has been prepared for the user. Awaiting explicit user approval before applying changes.`,
      proposal: res.proposal,
    };
  }

  return { success: false, error: `Unknown tool: "${name}"` };
}

// ─── System Prompt ─────────────────────────────────────────────────────────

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

function summarizeToolResultForLlm(toolName, toolResult) {
  if (!toolResult || typeof toolResult !== 'object') return toolResult;
  if ((toolName === 'propose_file_edit' || toolName === 'propose_file_changes') && toolResult.proposal) {
    return {
      success: toolResult.success,
      message: toolResult.message,
      proposalId: toolResult.proposal.proposalId,
      status: toolResult.proposal.status,
      changes: toolResult.proposal.changes.map(c => ({ path: c.path, action: c.action, stats: c.stats })),
    };
  }
  if ((toolName === 'create_task_plan' || toolName === 'update_task_step') && toolResult.taskPlan) {
    return {
      success: toolResult.success,
      message: toolResult.message,
      planId: toolResult.taskPlan.planId,
      title: toolResult.taskPlan.title,
      status: toolResult.taskPlan.status,
      steps: toolResult.taskPlan.steps.map(s => ({ id: s.id, title: s.title, status: s.status, targetFiles: s.targetFiles })),
    };
  }
  return toolResult;
}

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

// ─── Token Usage Tracking, Deduplication & Deterministic Helpers ───────────
const MAX_USAGE_RECORDS = 100;
const DEDUPE_CACHE_TTL_MS = 3000;
const inFlightRequests = new Map();
const recentResponseCache = new Map();
const usageTracker = {
  totalGroqCalls: 0,
  deterministicBypassCount: 0,
  dedupedCount: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalTokens: 0,
  byPurpose: {},
  recentCalls: [],
};

function recordGroqUsage({ purpose = 'chat', model = DEFAULT_MODEL, usage = null, status = 200, durationMs = 0 }) {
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
    model,
    status,
    inputTokens,
    outputTokens,
    totalTokens,
    durationMs,
  });
  if (usageTracker.recentCalls.length > MAX_USAGE_RECORDS) {
    usageTracker.recentCalls.shift();
  }

  console.log(
    `[Groq Usage Vercel] purpose=${purpose} model=${model} status=${status} in=${inputTokens} out=${outputTokens} total=${totalTokens} sessionTotal=${usageTracker.totalTokens} durationMs=${durationMs}`
  );
  return { inputTokens, outputTokens, totalTokens };
}

function getFileNodeContent(node) {
  return typeof node === 'string' ? node : (node?.value ?? node?.content ?? '');
}

function computeRequestDedupeKey({ model, messages, fileTree, taskPlan }) {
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
    .update(JSON.stringify({ model, lastMsg, count: messages.length, treePairs, planSig }))
    .digest('hex');
}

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
  const list = Array.isArray(testResults?.results)
    ? testResults.results
    : (Array.isArray(testResults?.tests) ? testResults.tests : []);
  const lines = [
    `Automated Test Results: **${s.passed || 0} Passed**, **${s.failed || 0} Failed**, **${s.notTested || 0} Not Tested**.`,
  ];
  for (const tc of list.slice(0, 15)) {
    const statusLabel = String(tc.status || 'unknown').toUpperCase();
    const detail = tc.errorDetails || tc.actual || tc.message || '';
    lines.push(`- [${statusLabel}] ${tc.name || tc.id}${detail ? ` — ${detail}` : ''}`);
  }
  return lines.join('\n');
}

function tryDeterministicResponse({ lastUserText, hasProjectContext, fileTree, activeTaskPlan }) {
  const trimmed = (lastUserText || '').trim();
  const explicitRegenerate = /\b(regenerate|redo|re-run|rerun|retry|again|force)\b/i.test(trimmed);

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

  if (/^(?:please\s+)?(?:list|show|what\s+are)\s+(?:all\s+)?(?:the\s+)?(?:project\s+)?files(?:\s+in\s+(?:the\s+)?project)?\s*\??$/i.test(trimmed)) {
    const res = executeTool('list_files', {}, fileTree, {});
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

  const readMatch = trimmed.match(
    /^(?:please\s+)?(?:read|show|open|view|print|display|cat|get)\s+(?:the\s+)?(?:file\s+|contents?\s+of\s+)?["'`]?([a-zA-Z0-9_./-]+\.[a-zA-Z0-9]+)["'`]?(?:\s+file)?\s*\??$/i
  );
  if (readMatch && !/\b(explain|analyze|summarize|review|debug|fix|edit|modify|update|change|refactor|improve)\b/i.test(trimmed)) {
    const targetPath = readMatch[1];
    const res = executeTool('read_file', { path: targetPath }, fileTree, {});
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

  if (
    /\b(?:check\s+syntax|syntax\s+check|validate\s+(?:the\s+)?(?:code|html|css|js|files?|project)|static\s+(?:analysis|check)|lint(?:\s+project|\s+files?)?)\b/i.test(trimmed) &&
    !/\b(fix|propose|edit|modify|update|change|patch|refactor|how\s+to)\b/i.test(trimmed)
  ) {
    const res = executeTool('diagnose_code', {}, fileTree, {});
    return {
      reason: 'deterministic_syntax_validation',
      content: formatDiagnosticsMarkdown(res),
      toolCalls: [{ tool: 'diagnose_code', args: {}, success: res.success !== false }],
    };
  }

  if (/^(?:please\s+)?(?:run|execute)\s+(?:all\s+|the\s+)?(?:project\s+|static\s+|contract\s+)?tests?\s*\??$/i.test(trimmed)) {
    const res = executeTool('run_project_tests', {}, fileTree, {});
    return {
      reason: 'deterministic_run_tests',
      content: formatTestResultsMarkdown(res.testResults),
      testResults: res.testResults || undefined,
      toolCalls: [{ tool: 'run_project_tests', args: {}, success: res.success !== false }],
    };
  }

  return null;
}

// ─── Groq API Caller ──────────────────────────────────────────────────────

function shouldFallbackOnError(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.emptyResponse) return true;
  const status = Number(err.status) || 0;
  if ([401, 402, 403, 404, 408, 429].includes(status) || status >= 500) return true;
  const msg = String(err.message || '');
  return err.code === 'ENOTFOUND' || err.cause?.code === 'ENOTFOUND' || msg.includes('fetch failed');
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

async function callProvider(provider, messages, { tools = null, toolChoice = 'auto', maxTokens = 2000, purpose = 'agent_chat', stream = false, onToken = null } = {}) {
  const effectiveMaxTokens = provider.name === 'openrouter' ? Math.max(maxTokens, 2000) : maxTokens;
  const payload = { model: provider.model, messages, temperature: 0.5, max_tokens: effectiveMaxTokens };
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
    const tid = setTimeout(() => controller.abort(), provider.timeoutMs || 35000);
    console.log(`[AI Router Vercel] Active provider=${provider.name} model=${provider.model} purpose=${purpose}`);
    let resp;
    try {
      resp = await fetch(provider.url, {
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
        model: provider.model,
        status: fetchErr.name === 'AbortError' ? 504 : 503,
        durationMs: Date.now() - startMs,
      });
      throw fetchErr;
    } finally {
      clearTimeout(tid);
    }

    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      const errMsg = errBody.error?.message || `Provider ${provider.name} HTTP ${resp.status}`;

      // Rule 3: Never auto-retry HTTP 429 or quota errors
      if (resp.status === 429) {
        recordGroqUsage({ purpose, model: provider.model, status: 429, durationMs: Date.now() - startMs });
        const err = new Error(errMsg || 'AI rate limit reached.');
        err.status = 429;
        throw err;
      }

      if (
        resp.status === 400 &&
        !toolParseRetried &&
        attempt === 0 &&
        (errMsg.includes('Failed to parse tool call arguments') || errBody.error?.code === 'tool_use_failed')
      ) {
        recordGroqUsage({ purpose: `${purpose}_malformed_tool`, model: provider.model, status: 400, durationMs: Date.now() - startMs });
        toolParseRetried = true;
        payload.temperature = 0.2;
        console.warn(`[AI Chat Vercel] ${provider.name} malformed tool JSON detected, retrying once with temperature 0.2...`);
        continue;
      }

      recordGroqUsage({ purpose, model: provider.model, status: resp.status, durationMs: Date.now() - startMs });
      const err = new Error(errMsg);
      err.status = resp.status;
      throw err;
    }

    const data = stream
      ? await consumeOpenAiSseStream(resp, onToken)
      : await resp.json();
    const choice = data?.choices?.[0];
    const msg = choice?.message;
    const hasToolCalls = Array.isArray(msg?.tool_calls) && msg.tool_calls.length > 0;
    const hasText = Boolean(msg?.content && String(msg.content).trim());
    if (!choice || (!hasToolCalls && !hasText && choice.finish_reason === 'length')) {
      recordGroqUsage({
        purpose,
        model: data?.model || provider.model,
        usage: data?.usage || null,
        status: 502,
        durationMs: Date.now() - startMs,
      });
      const emptyErr = new Error(`Provider ${provider.name} returned empty output.`);
      emptyErr.status = 502;
      emptyErr.emptyResponse = true;
      throw emptyErr;
    }

    data._recordedUsage = recordGroqUsage({
      purpose,
      model: data?.model || provider.model,
      usage: data?.usage || null,
      status: 200,
      durationMs: Date.now() - startMs,
    });
    return data;
  }
}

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
      if (idx + 1 < providers.length && !emittedAny && shouldFallbackOnError(err)) {
        const nextProvider = providers[idx + 1];
        console.warn(
          `[AI Fallback Vercel] Provider ${provider.name} (${provider.model}) failed (status=${err.status || err.name || 'ERR'}, reason="${err.message}"). Switching to ${nextProvider.name} (${nextProvider.model}).`
        );
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

// ─── Handler ──────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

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
    if (!wantsStream) return res.status(200).json(payload);
    startSse();
    if (payload?.message?.content) {
      sendSse('delta', { content: payload.message.content });
    }
    sendSse('done', payload);
    return res.end();
  };

  try {
    const { messages, fileTree: clientFileTree, taskPlan: clientTaskPlan } = req.body || {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Messages array is required.' });
    }

    const providers = getConfiguredProviders();
    const model = providers[0]?.model || DEFAULT_MODEL;
    const fileTree = (clientFileTree && typeof clientFileTree === 'object' && Object.keys(clientFileTree).length > 0)
      ? clientFileTree
      : null;

    const sanitized = messages
      .filter(m => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
      .map(m => ({ role: m.role, content: m.content.trim() }));

    if (sanitized.length === 0) {
      return res.status(400).json({ error: 'At least one valid message is required.' });
    }

    const hasProject = Boolean(fileTree && Object.keys(fileTree).length > 0);
    let activeTaskPlan = clientTaskPlan || null;
    const lastUserText = [...sanitized].reverse().find(m => m.role === 'user')?.content || '';

    const deterministicResult = tryDeterministicResponse({
      lastUserText,
      hasProjectContext: hasProject,
      fileTree,
      activeTaskPlan,
    });
    if (deterministicResult) {
      usageTracker.deterministicBypassCount += 1;
      console.log(`[Groq Usage Vercel] deterministic bypass reason=${deterministicResult.reason} in=0 out=0 total=0`);
      return sendPayload({
        success: true,
        message: { role: 'assistant', content: deterministicResult.content },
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
      return res.status(500).json({ error: 'CollabCode AI is not configured on the server.' });
    }

    const explicitRegenerate = /\b(regenerate|redo|re-run|rerun|retry|again|force)\b/i.test(lastUserText);
    const dedupeKey = computeRequestDedupeKey({ model, messages: sanitized, fileTree, taskPlan: activeTaskPlan });

    if (!explicitRegenerate) {
      const cached = recentResponseCache.get(dedupeKey);
      if (cached && (Date.now() - cached.timestamp) < DEDUPE_CACHE_TTL_MS) {
        usageTracker.dedupedCount += 1;
        return sendPayload({
          ...cached.payload,
          usage: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, deterministic: false, deduped: true },
        });
      }

      if (inFlightRequests.has(dedupeKey)) {
        usageTracker.dedupedCount += 1;
        const sharedPayload = await inFlightRequests.get(dedupeKey);
        return sendPayload({
          ...sharedPayload,
          usage: { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, deterministic: false, deduped: true },
        });
      }
    }

    if (wantsStream) {
      startSse();
    }

    let streamedAnyToken = false;
    const executeVercelTurn = async () => {
      const snapshot = hasProject
        ? buildCompactFileSnapshot(fileTree, lastUserText, activeTaskPlan)
        : { text: '', allFilesComplete: false };
      const selectedTools = selectToolsForRequest(hasProject, activeTaskPlan, sanitized, fileTree, {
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

      const historyLimit = activeTaskPlan ? 2 : 4;
      const boundedHistory = sanitized.slice(-historyLimit).map((m, idx, arr) => {
        const isLast = idx === arr.length - 1;
        if (isLast) return m;
        const limit = m.role === 'assistant' ? 350 : 700;
        return m.content.length > limit
          ? { role: m.role, content: m.content.slice(0, limit) + '\n... [truncated]' }
          : m;
      });

      const conversationMessages = [
        { role: 'system', content: systemContent },
        ...boundedHistory,
      ];

      const toolCallsLog = [];
      const toolObservations = [];
      let activeProposal = null;
      let activeTestPlan = null;
      let activeTestResults = null;
      let planCreatedThisTurn = false;
      let finalContent = null;
      let lastData = null;
      let activeProviderIndex = 0;
      const requestUsage = { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      const maxIters = Math.min(MAX_TOOL_ITERATIONS, 4);
      const reqMaxTokens = !toolsEnabled ? 900 : (activeTaskPlan ? 1600 : 1300);

      for (let i = 0; i < maxIters; i++) {
        if (i > 0) {
          await new Promise(r => setTimeout(r, 250));
        }

        const purpose = i === 0
          ? (activeTaskPlan ? 'agent_plan_step' : (toolsEnabled ? 'agent_chat' : 'general_chat'))
          : `agent_tool_turn_${i + 1}`;

        const fallbackResult = await callWithFallback(providers, activeProviderIndex, conversationMessages, {
          tools: toolsEnabled ? selectedTools : null,
          toolChoice: 'auto',
          maxTokens: reqMaxTokens,
          purpose,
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
          const err = new Error('No response from AI service.');
          err.status = 502;
          throw err;
        }

        const msg = choice.message;

        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          if (!toolsEnabled) {
            finalContent = msg.content?.trim() || 'Please open or attach a project workspace to inspect or edit files.';
            break;
          }

          conversationMessages.push({
            role: 'assistant',
            content: msg.content || null,
            tool_calls: msg.tool_calls,
          });

          for (const tc of msg.tool_calls) {
            const toolName = tc.function?.name;
            let toolArgs = {};
            let parseError = null;
            try {
              toolArgs = JSON.parse(tc.function?.arguments || '{}');
            } catch (err) {
              parseError = err.message || 'Malformed JSON arguments';
            }

            let result;
            if (parseError) {
              result = {
                success: false,
                error: `Invalid JSON arguments for tool "${toolName}": ${parseError}. Please retry with valid JSON.`,
              };
            } else if (
              planCreatedThisTurn &&
              (toolName === 'propose_file_edit' || toolName === 'propose_file_changes' || toolName === 'update_task_step')
            ) {
              result = {
                success: false,
                error: 'Execution plan was just created and awaits explicit user approval before modifying files or executing steps.',
              };
            } else {
              result = executeTool(toolName, toolArgs, fileTree, {
                activeTaskPlan,
                activeProposal,
              });
            }

            if (result && result.proposal) activeProposal = result.proposal;
            if (result && result.testPlan) activeTestPlan = result.testPlan;
            if (result && result.testResults) activeTestResults = result.testResults;
            if (result && result.taskPlan) {
              activeTaskPlan = result.taskPlan;
              if (toolName === 'create_task_plan') planCreatedThisTurn = true;
            }
            toolCallsLog.push({ tool: toolName, args: toolArgs, success: result.success !== false });
            toolObservations.push(`${toolName}: ${result.message || result.error || (result.success ? 'ok' : 'failed')}`);

            const llmToolResult = summarizeToolResultForLlm(toolName, result);
            conversationMessages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(llmToolResult) });
          }

          if (planCreatedThisTurn && activeTaskPlan) break;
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
          if (activeTestResults) break;
          if (activeTestPlan && !(/\brun\b/i.test(lastUserText) && /\btests?\b/i.test(lastUserText))) break;
          continue;
        }

        finalContent = msg.content?.trim() || msg.reasoning?.trim() || 'No answer generated.';
        break;
      }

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
          finalContent = `Completed tool inspection:\n${toolObservations.map(obs => `- ${obs}`).join('\n')}`;
        } else {
          finalContent = 'Task completed successfully.';
        }
      }

      if (!activeProposal && !planCreatedThisTurn && finalContent && hasProject) {
        const jsonMatch = finalContent.match(/```(?:json)?\s*(\{\s*"path"\s*:\s*"[^"]+".*?\})\s*```/s);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[1]);
            if (parsed.path && typeof parsed.content === 'string') {
              const fallbackRes = executeTool('propose_file_edit', parsed, fileTree, { activeTaskPlan });
              if (fallbackRes.proposal) activeProposal = fallbackRes.proposal;
            }
          } catch {}
        }
      }

      return {
        success: true,
        message: { role: 'assistant', content: finalContent },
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

    const runPromise = executeVercelTurn();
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
      return res.status(200).json(responsePayload);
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
      return sendErr(504, 'Request timed out. Please try again.');
    }

    console.error('[AI Chat Vercel] Error:', error.message);

    if (error.status === 401) return sendErr(401, 'Authentication failure: Invalid AI service credentials.');
    if (error.status === 404) return sendErr(404, 'CollabCode AI model is currently unavailable.');
    if (error.status === 429) return sendErr(429, 'Rate limit exceeded: CollabCode AI is temporarily busy. Please wait.');
    if (error.status >= 500) return sendErr(502, 'CollabCode AI service error. Please try again.');

    return sendErr(500, 'An internal error occurred while communicating with CollabCode AI.');
  }
}
