'use strict';

const { request } = require('../lib/http');
const cfgmod = require('../lib/config');

const NOTION = 'https://api.notion.com/v1';

function setup(cfg) {
  const c = cfgmod.connector(cfg, 'notion');
  const token = (process.env.NOTION_TOKEN || c.token || '').trim();
  if (!token) throw new Error('Notion is not set up yet (missing NOTION_TOKEN). Create an internal integration at notion.so/my-integrations, share the pages with it, then put the secret in config.json.');
  return {
    base: cfgmod.connectorBase(cfg, 'notion', NOTION),
    headers: {
      authorization: `Bearer ${token}`,
      'notion-version': String(process.env.NOTION_VERSION || c.version || '2025-09-03'),
      'content-type': 'application/json',
    },
  };
}

function richText(rich) {
  return (rich || []).map((r) => r.plain_text || (r.text && r.text.content) || '').join('');
}

function blockLine(block) {
  const type = block.type;
  const value = block[type] || {};
  const text = richText(value.rich_text || value.title);
  if (type === 'divider') return '---';
  if (!text) return '';
  if (type.startsWith('heading_')) return `${'#'.repeat(Number(type.slice(-1)) || 1)} ${text}`;
  if (type === 'bulleted_list_item') return `- ${text}`;
  if (type === 'numbered_list_item') return `1. ${text}`;
  if (type === 'to_do') return `[${value.checked ? 'x' : ' '}] ${text}`;
  if (type === 'code') return '```\n' + text + '\n```';
  if (type === 'quote') return `> ${text}`;
  return text;
}

async function search(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const body = { page_size: Math.min(Math.max(Number(args.max_results) || 10, 1), 25) };
  if (args.query) body.query = String(args.query);
  if (args.only === 'pages' || args.only === 'databases') body.filter = { property: 'object', value: args.only === 'pages' ? 'page' : 'database' };
  const res = await request(`${s.base}/search`, { method: 'POST', headers: s.headers, body: JSON.stringify(body) });
  const results = res.results || [];
  if (!results.length) return 'Nothing matched. If the page exists, check that it is shared with the integration in Notion.';
  return results
    .map((r) => {
      const title = r.object === 'database'
        ? richText((r.title || []))
        : richText(((r.properties || {}).title || (r.properties || {}).Name || {}).title || []);
      return `${r.id} | ${r.object} | ${title || '(untitled)'} | ${r.url || ''}`;
    })
    .join('\n');
}

async function readPage(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const id = String(args.page_id || '').trim();
  if (!id) throw new Error('page_id is required');
  const out = [];
  let cursor;
  let pages = 0;
  do {
    const url = `${s.base}/blocks/${encodeURIComponent(id)}/children?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await request(url, { headers: s.headers });
    for (const block of res.results || []) {
      if (block.type === 'child_page') {
        out.push(`## ${block.child_page.title} (${block.id})`);
        continue;
      }
      const line = blockLine(block);
      if (line) out.push(line);
      if (block.has_children && block.type !== 'child_page' && pages < 40) {
        pages += 1;
        try {
          const kids = await request(`${s.base}/blocks/${encodeURIComponent(block.id)}/children?page_size=100`, { headers: s.headers });
          for (const kid of kids.results || []) {
            const kidLine = blockLine(kid);
            if (kidLine) out.push('  ' + kidLine);
          }
        } catch {
          out.push('  (nested blocks could not be read)');
        }
      }
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out.join('\n').slice(0, 40000) || '(page has no readable text blocks)';
}

async function createPage(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const title = String(args.title || '').trim();
  if (!title) throw new Error('title is required');
  if (!args.parent_page_id && !args.parent_database_id) throw new Error('pass parent_page_id or parent_database_id');
  const body = {
    parent: args.parent_database_id ? { database_id: args.parent_database_id } : { page_id: args.parent_page_id },
    properties: args.parent_database_id
      ? { Name: { title: [{ text: { content: title } }] } }
      : { title: { title: [{ text: { content: title } }] } },
  };
  if (args.content) {
    body.children = String(args.content)
      .split(/\n{2,}/)
      .filter(Boolean)
      .map((chunk) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: chunk.slice(0, 2000) } }] } }));
  }
  const res = await request(`${s.base}/pages`, { method: 'POST', headers: s.headers, body: JSON.stringify(body) });
  return `Created page ${res.id} ${res.url || ''}`;
}

async function append(args) {
  const cfg = cfgmod.load();
  const s = setup(cfg);
  const id = String(args.page_id || '').trim();
  if (!id) throw new Error('page_id is required');
  const text = String(args.content || '').trim();
  if (!text) throw new Error('content is required');
  const children = text
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((chunk) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: chunk.slice(0, 2000) } }] } }));
  const res = await request(`${s.base}/blocks/${encodeURIComponent(id)}/children`, { method: 'PATCH', headers: s.headers, body: JSON.stringify({ children }) });
  return `Appended ${(res.results || []).length} block(s) to ${id}`;
}

module.exports = {
  read: [
    {
      name: 'notion_search',
      description: 'Search Notion pages and databases the integration can see. Returns one line per result: id | object | title | url.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text to search for in titles' },
          only: { type: 'string', enum: ['pages', 'databases'], description: 'Limit results to pages or databases' },
          max_results: { type: 'integer', description: '1-25, default 10' },
        },
      },
      handler: search,
    },
    {
      name: 'notion_read_page',
      description: 'Read a Notion page as plain text (headings, lists, to-dos, quotes and one level of nested blocks).',
      inputSchema: {
        type: 'object',
        properties: { page_id: { type: 'string', description: 'Page id from notion_search' } },
        required: ['page_id'],
      },
      handler: readPage,
    },
  ],
  write: [
    {
      name: 'notion_create_page',
      description: 'Create a Notion page inside a page or database. Only use it when the person asked for the page to be created.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          parent_page_id: { type: 'string' },
          parent_database_id: { type: 'string' },
          content: { type: 'string', description: 'Body text; blank lines separate paragraphs' },
        },
        required: ['title'],
      },
      handler: createPage,
    },
    {
      name: 'notion_append',
      description: 'Append paragraphs to an existing Notion page.',
      inputSchema: {
        type: 'object',
        properties: {
          page_id: { type: 'string' },
          content: { type: 'string', description: 'Text to append; blank lines separate paragraphs' },
        },
        required: ['page_id', 'content'],
      },
      handler: append,
    },
  ],
};
