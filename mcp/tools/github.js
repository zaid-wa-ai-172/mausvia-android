'use strict';

const { request } = require('../lib/http');
const cfgmod = require('../lib/config');

const API = 'https://api.github.com';

function setup(cfg) {
  const c = cfgmod.connector(cfg, 'github');
  const token = (process.env.GITHUB_TOKEN || c.token || '').trim();
  if (!token) throw new Error('GitHub is not set up yet (missing GITHUB_TOKEN). Make a fine-grained or classic personal access token with repo access and put it in config.json.');
  return {
    base: cfgmod.connectorBase(cfg, 'github', API),
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'mausvia-mcp',
    },
  };
}

async function whoami() {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const me = await request(`${s.base}/user`, { headers: s.headers });
  return `${me.login} (${me.name || 'no name'}) | ${me.public_repos} public repos`;
}

async function listRepos(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const limit = Math.min(Math.max(Number(args.max_results) || 15, 1), 50);
  const res = await request(`${s.base}/user/repos?per_page=${limit}&sort=${encodeURIComponent(args.sort || 'updated')}`, { headers: s.headers });
  return (res || [])
    .map((r) => `${r.full_name} | ${r.private ? 'private' : 'public'} | updated ${r.updated_at} | ${r.description || ''}`)
    .join('\n') || 'No repositories.';
}

async function getRepo(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const repo = String(args.repo || '').trim();
  if (!repo.includes('/')) throw new Error('repo must be owner/name');
  const r = await request(`${s.base}/repos/${repo}`, { headers: s.headers });
  return [
    `${r.full_name} | ${r.private ? 'private' : 'public'}`,
    `default branch: ${r.default_branch}`,
    `stars ${r.stargazers_count}, forks ${r.forks_count}, open issues ${r.open_issues_count}`,
    r.description || '',
    r.html_url,
  ].join('\n');
}

async function listIssues(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const repo = String(args.repo || '').trim();
  const state = args.state || 'open';
  const limit = Math.min(Math.max(Number(args.max_results) || 10, 1), 30);
  const res = await request(`${s.base}/repos/${repo}/issues?state=${encodeURIComponent(state)}&per_page=${limit}`, { headers: s.headers });
  return (res || []).map((i) => `#${i.number} | ${i.state} | ${i.title} | ${(i.user || {}).login || ''}`).join('\n') || 'No issues.';
}

async function readFile(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const repo = String(args.repo || '').trim();
  const path = String(args.path || '').replace(/^\/+/, '');
  if (!repo || !path) throw new Error('repo and path are required');
  const ref = args.ref ? `?ref=${encodeURIComponent(args.ref)}` : '';
  const res = await request(`${s.base}/repos/${repo}/contents/${path}${ref}`, { headers: s.headers });
  if (Array.isArray(res)) return res.map((f) => `${f.type} | ${f.path}`).join('\n');
  const text = res.content ? Buffer.from(res.content, 'base64').toString('utf8') : '';
  return `# ${res.path} (${res.sha.slice(0, 7)})\n\n${text.slice(0, 40000)}`;
}

async function searchCode(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const q = String(args.query || '').trim();
  if (!q) throw new Error('query is required');
  const res = await request(`${s.base}/search/code?per_page=20&q=${encodeURIComponent(q)}`, { headers: s.headers });
  return `total ${res.total_count}\n` + (res.items || []).map((i) => `${i.repository.full_name} | ${i.path}`).join('\n');
}

async function createIssue(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const repo = String(args.repo || '').trim();
  const title = String(args.title || '').trim();
  if (!repo || !title) throw new Error('repo and title are required');
  const res = await request(`${s.base}/repos/${repo}/issues`, {
    method: 'POST',
    headers: s.headers,
    body: JSON.stringify({ title, body: args.body || '' }),
  });
  return `Created #${res.number}: ${res.html_url}`;
}

module.exports = {
  read: [
    {
      name: 'github_whoami',
      description: 'Show which GitHub account the connected token belongs to.',
      inputSchema: { type: 'object', properties: {} },
      handler: whoami,
    },
    {
      name: 'github_list_repos',
      description: 'List repositories for the connected GitHub account.',
      inputSchema: {
        type: 'object',
        properties: {
          sort: { type: 'string', enum: ['updated', 'pushed', 'created', 'full_name'], description: 'Default updated' },
          max_results: { type: 'integer', description: '1-50, default 15' },
        },
      },
      handler: listRepos,
    },
    {
      name: 'github_get_repo',
      description: 'Show one repository: visibility, default branch, stars, description and URL.',
      inputSchema: {
        type: 'object',
        properties: { repo: { type: 'string', description: 'owner/name' } },
        required: ['repo'],
      },
      handler: getRepo,
    },
    {
      name: 'github_list_issues',
      description: 'List issues on a repository.',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'owner/name' },
          state: { type: 'string', enum: ['open', 'closed', 'all'] },
          max_results: { type: 'integer', description: '1-30, default 10' },
        },
        required: ['repo'],
      },
      handler: listIssues,
    },
    {
      name: 'github_read_file',
      description: 'Read a file or list a directory in a repository.',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'owner/name' },
          path: { type: 'string', description: 'File or directory path' },
          ref: { type: 'string', description: 'Branch, tag or commit (optional)' },
        },
        required: ['repo', 'path'],
      },
      handler: readFile,
    },
    {
      name: 'github_search_code',
      description: 'Search code on GitHub with the search syntax (e.g. "repo:owner/name mcp").',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
      handler: searchCode,
    },
  ],
  write: [
    {
      name: 'github_create_issue',
      description: 'Open a GitHub issue. Only use it when the person asked for the issue to be created.',
      inputSchema: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'owner/name' },
          title: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['repo', 'title'],
      },
      handler: createIssue,
    },
  ],
};
