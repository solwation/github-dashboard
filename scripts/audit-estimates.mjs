// Estimate accuracy audit (#351, #446, #509). Read-only on GitHub; raw issue content stays in memory.
// Usage: node scripts/audit-estimates.mjs [--record] [--window=board|statistics] [owner/repo ...]
// --window: `board` (default) replays the board's 30-day window, `statistics` the adaptive 90-day
// fallback Statistics uses (#521). History lines are compared only with lines of the same window.
// Without repositories it measures every repository of `solwation` the gh token can read.
// stdout/stderr and docs/estimate-history.jsonl only ever contain aggregates; private
// repositories are pooled without names. See docs/estimate-calibration.md.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import ts from 'typescript';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const HISTORY_FILE = `${root}docs/estimate-history.jsonl`;
const DEFAULT_OWNER = 'solwation';
// The model revision is the last commit touching these files (#509).
const MODEL_FILES = ['src/lib/estimates.ts', 'src/lib/story-points.ts', 'src/lib/statistics-estimates.ts'];

const args = process.argv.slice(2);
const record = args.includes('--record');
const windowArgs = args.filter(arg => arg.startsWith('--window='));
const estimateWindow = windowArgs.length ? windowArgs.at(-1).slice('--window='.length) : 'board';
const unknown = args.filter(arg => arg.startsWith('-') && arg !== '--record' && !arg.startsWith('--window='));
if (unknown.length || !['board', 'statistics'].includes(estimateWindow) || args.some(arg => !arg.startsWith('-') && !/^[\w.-]+\/[\w.-]+$/.test(arg))) {
  console.error('Usage: node scripts/audit-estimates.mjs [--record] [--window=board|statistics] [owner/repository ...]');
  process.exit(2);
}

async function git(...gitArgs) {
  try { return (await exec('git', gitArgs, { cwd: root })).stdout.trim() || null; } catch { return null; }
}
// Repository names are masked in error text, since a failing repository may be private.
const masked = new Set();
const mask = text => [...masked].sort((a, b) => b.length - a.length).reduce((value, secret) => value.split(secret).join('<repository>'), text);
async function graphql(query, variables = {}) {
  const ghArgs = ['api', 'graphql', '-f', `query=${query}`];
  for (const [key, value] of Object.entries(variables)) ghArgs.push('-F', `${key}=${value ?? 'null'}`);
  for (let attempt = 0; ; attempt++) {
    try {
      const { stdout } = await exec('gh', ghArgs, { maxBuffer: 64 * 1024 * 1024 });
      const result = JSON.parse(stdout);
      if (result.errors) throw new Error(result.errors.map(error => error.type ?? 'GraphQL error').join(', '));
      return result.data;
    } catch (error) {
      if (attempt >= 3) throw new Error(`GitHub GraphQL request failed: ${mask(String(error.stderr || error.message || error).trim().split('\n')[0]).slice(0, 200)}`);
      await new Promise(resolve => setTimeout(resolve, 5000 * (attempt + 1)));
    }
  }
}

const eventFields = `pageInfo {hasNextPage endCursor} nodes {
  __typename
  ... on LabeledEvent { createdAt label {name} }
  ... on UnlabeledEvent { createdAt label {name} }
  ... on ClosedEvent { createdAt }
  ... on ReopenedEvent { createdAt }
}`;
const eventTypes = 'itemTypes:[LABELED_EVENT, UNLABELED_EVENT, CLOSED_EVENT, REOPENED_EVENT]';
const issuesQuery = `query($owner:String!, $name:String!, $cursor:String) { repository(owner:$owner,name:$name) { isPrivate
 issues(first:50,after:$cursor,orderBy:{field:CREATED_AT,direction:ASC}) { totalCount pageInfo {hasNextPage endCursor} nodes {
 databaseId number title body state createdAt updatedAt closedAt labels(first:100) {nodes {name color} pageInfo {hasNextPage}}
 subIssues(first:100) {nodes {databaseId} pageInfo {hasNextPage}}
 timelineItems(first:30, ${eventTypes}) {${eventFields}}
 } } } rateLimit {remaining resetAt} }`;
const moreEventsQuery = `query($owner:String!,$name:String!,$number:Int!,$cursor:String) {
  repository(owner:$owner,name:$name) {issue(number:$number) {timelineItems(first:100,after:$cursor,${eventTypes}) {${eventFields}}}} }`;
const eventNames = { LabeledEvent: 'labeled', UnlabeledEvent: 'unlabeled', ClosedEvent: 'closed', ReopenedEvent: 'reopened' };

// ESTIMATE_AUDIT_BASELINE_REF: score with the point scorer of another revision, inside the current model.
const baselineRef = process.env.ESTIMATE_AUDIT_BASELINE_REF || undefined;
const transpile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const baselineSource = baselineRef ? (await exec('git', ['show', `${baselineRef}:src/lib/story-points.ts`], { cwd: root })).stdout : null;
const baselinePlugin = baselineSource && {
  name: 'estimate-audit-baseline-points',
  enforce: 'pre',
  resolveId(source) {
    if (source === 'virtual:baseline-story-points' || source === 'virtual:current-story-points') return `\0${source}`;
  },
  load(id) {
    if (id === '\0virtual:baseline-story-points') return transpile(baselineSource);
    if (id === '\0virtual:current-story-points') return transpile(readFileSync(`${root}src/lib/story-points.ts`, 'utf8'));
    if (id.split('?')[0].endsWith('/src/lib/story-points.ts')) {
      // Everything else (group sums, validation) stays current; only the scorer is the baseline's.
      return `import * as base from 'virtual:baseline-story-points';
export * from 'virtual:current-story-points';
export const approximatePoints = base.approximatePoints;
export const storyPoints = base.storyPoints ?? (issue => ({ points: base.approximatePoints(issue), source: 'local' }));`;
    }
  },
};

async function repositories() {
  const named = args.filter(arg => !arg.startsWith('-'));
  if (named.length) return named;
  const { stdout } = await exec('gh', ['repo', 'list', DEFAULT_OWNER, '--limit', '1000', '--no-archived', '--json', 'nameWithOwner,hasIssuesEnabled'], { maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(stdout).filter(repo => repo.hasIssuesEnabled).map(repo => repo.nameWithOwner).sort();
}

const server = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, logLevel: 'error', plugins: baselinePlugin ? [baselinePlugin] : [] });
let exitCode = 0;
try {
  const { closedWorkPeriod } = await server.ssrLoadModule('/src/lib/model.ts');
  const audit = await server.ssrLoadModule('/src/lib/estimate-audit.ts');
  const recordedAt = new Date().toISOString();
  const now = Date.parse(recordedAt);
  const list = await repositories();
  for (const repository of list) { masked.add(repository); masked.add(repository.split('/')[1]); }
  const measured = [];
  let privateIndex = 0;
  for (const [index, repository] of list.entries()) {
    const [owner, name] = repository.split('/');
    let cursor = null, isPrivate = null, label = `repository ${index + 1}/${list.length}`;
    const issues = [], childIds = new Map();
    do {
      const data = await graphql(issuesQuery, { owner, name, cursor });
      if (!data.repository) throw new Error(`${label}: not readable`);
      if (isPrivate === null) {
        isPrivate = data.repository.isPrivate;
        // Private names never reach the output, not even progress lines.
        label = isPrivate ? `private repository ${++privateIndex} (${index + 1}/${list.length})` : `${repository} (${index + 1}/${list.length})`;
      }
      const page = data.repository.issues;
      for (const node of page.nodes) {
        const raw = [...node.timelineItems.nodes];
        let extra = node.timelineItems.pageInfo;
        while (extra.hasNextPage) {
          const more = (await graphql(moreEventsQuery, { owner, name, number: node.number, cursor: extra.endCursor })).repository.issue.timelineItems;
          raw.push(...more.nodes); extra = more.pageInfo;
        }
        if (node.labels.pageInfo.hasNextPage) throw new Error(`${label}: an issue has more than 100 labels; refusing incomplete sizing`);
        const issue = { id: node.databaseId, number: node.number, title: node.title, body: node.body, html_url: '',
          state: node.state.toLowerCase(), created_at: node.createdAt, updated_at: node.updatedAt, closed_at: node.closedAt,
          labels: node.labels.nodes, assignees: [] };
        if (issue.closed_at) {
          const timeline = raw.map((event, id) => ({ id, event: eventNames[event.__typename], created_at: event.createdAt, label: event.label }));
          const period = closedWorkPeriod(timeline, issue.closed_at);
          if (period) { issue.workStartedAt = period.start; if (period.waitMs > 0) issue.waitMs = period.waitMs; }
        }
        if (node.subIssues.nodes.length) childIds.set(issue.id, node.subIssues.nodes.map(child => child.databaseId));
        issues.push(issue);
      }
      process.stderr.write(`${label}: ${issues.length}/${page.totalCount} issues; GraphQL remaining ${data.rateLimit.remaining}\n`);
      if (data.rateLimit.remaining < 50) {
        const wait = Math.max(0, Date.parse(data.rateLimit.resetAt) - Date.now()) + 5000;
        process.stderr.write(`Waiting ${Math.ceil(wait / 60000)} min for the GraphQL rate limit\n`);
        await new Promise(resolve => setTimeout(resolve, wait));
      }
      cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (cursor);
    // Sub-issues in other repositories are not read; a parent groups its same-repository sub-issues.
    const byId = new Map(issues.map(issue => [issue.id, issue]));
    const children = new Map([...childIds].map(([id, ids]) => [id, ids.flatMap(child => byId.has(child) ? [byId.get(child)] : [])]).filter(([, kids]) => kids.length));
    const replay = audit.replayRepository(issues, { children, now, window: estimateWindow });
    process.stderr.write(`${label}: ${replay.observations.length} forecasts evaluated\n`);
    measured.push({ name: repository, private: isPrivate, replay });
  }
  const commit = await git('rev-parse', 'HEAD');
  const mainRef = (await git('rev-parse', '--verify', '--quiet', 'origin/main')) ? 'origin/main' : 'main';
  const dirty = await git('status', '--porcelain', '--', ...MODEL_FILES);
  const result = audit.buildRecord(measured, {
    recordedAt,
    mainCommit: await git('merge-base', 'HEAD', mainRef),
    commit,
    modelRevision: await git('log', '-1', '--format=%H', '--', ...MODEL_FILES),
    ...(dirty ? { modelDirty: true } : {}),
    estimateWindow,
    ...(baselineRef ? { baselineRef } : {}),
  });
  const previous = existsSync(HISTORY_FILE) ? audit.lastRecord(readFileSync(HISTORY_FILE, 'utf8'), estimateWindow) : null;
  console.log(audit.formatRecord(result));
  console.log('');
  console.log(audit.formatComparison(previous, result));
  if (record) {
    appendFileSync(HISTORY_FILE, `${JSON.stringify(result)}\n`);
    console.log(`\nAppended to docs/estimate-history.jsonl`);
  } else {
    console.log(`\n${JSON.stringify(result)}`);
  }
} catch (error) {
  console.error(mask(String(error?.message ?? error)));
  exitCode = 1;
} finally { await server.close(); }
process.exitCode = exitCode;
