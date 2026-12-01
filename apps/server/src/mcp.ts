import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  addAttachmentFrom,
  assertAttachmentTargets,
  addItemsToProject,
  addNote,
  agenda,
  AmbiguousMatchError,
  changeItems,
  CHECKLIST_KINDS,
  createProjectWithChecklists,
  deleteItems,
  deleteNote,
  getNote,
  type Note,
  InvalidOperationError,
  ITEM_STATES,
  MAX_UPLOAD_BYTES,
  listNotes,
  listProjects,
  listTags,
  NotFoundError,
  openQuestions,
  preferredLink,
  PROJECT_COLORS,
  PROJECT_ICONS,
  PROJECT_STATUSES,
  projectMarkdown,
  readAttachmentContent,
  resolveProject,
  searchAll,
  setItemLinks,
  shoppingList,
  updateNote,
  updateProject,
  type Db,
  type FileStore,
  type ItemCreate,
  type ItemWithContext,
  type ServiceContext,
} from '@projectbench/core';
import { z, ZodError } from 'zod';
import { VERSION } from './config.ts';
import { attachmentInfo, type UploadLinks } from './uploads.ts';

const date = z.iso.date();
const priority = z.number().int().min(1).max(4).describe('1 = urgent, 2 = high, 3 = normal, 4 = low');
const projectRef = z.string().min(1).describe('Project id or title. Titles are matched fuzzily.');

const ITEM_NOTE =
  'Short remark or answer, shown under the item. Markdown (bold, lists, links); a YouTube link also shows as a video preview.';

const linkInput = z.object({
  url: z.string().describe('http(s) product URL'),
  shop: z.string().optional().describe('Shop name. Derived from the URL if omitted.'),
  price: z.number().nonnegative().optional().describe('Unit price'),
  currency: z.string().length(3).optional().describe('ISO currency code. Defaults to CHF.'),
  note: z.string().optional(),
  preferred: z.boolean().optional().describe('Use this link for totals and shop grouping'),
});

const itemInput = z.object({
  text: z.string().min(1),
  quantity: z.number().positive().optional(),
  unit: z.string().optional(),
  due_date: date.optional().describe('YYYY-MM-DD'),
  note: z.string().optional().describe(ITEM_NOTE),
  links: z.array(linkInput).max(20).optional(),
});

/** Fields update_item and update_items share. */
const itemChange = {
  state: z.enum(ITEM_STATES).optional(),
  checklist: z
    .string()
    .min(1)
    .optional()
    .describe("Checklist id, title or kind to move to, within the item's project. Created if the project has no match."),
  order_ref: z.string().nullable().optional(),
  paid_total: z.number().nonnegative().nullable().optional().describe('What the whole order cost. Set the same amount on every item of the order.'),
  paid_currency: z.string().length(3).nullable().optional().describe('Defaults to CHF'),
  expected_date: date.nullable().optional(),
  due_date: date.nullable().optional(),
};

const toChange = ({
  order_ref,
  paid_total,
  paid_currency,
  expected_date,
  due_date,
  ...fields
}: { [K in keyof typeof itemChange]?: z.infer<(typeof itemChange)[K]> } & Record<string, unknown>) => ({
  ...fields,
  orderRef: order_ref,
  paidTotal: paid_total,
  paidCurrency: paid_currency,
  expectedDate: expected_date,
  dueDate: due_date,
});

const noteOut = (note: Note) => ({
  id: note.id,
  created_at: note.createdAt,
  updated_at: note.updatedAt,
  source: note.source,
  pinned: note.pinned,
  body: note.body,
  attachments: note.attachments.map((a) => ({ id: a.id, filename: a.filename })),
});

const toItem = ({ due_date, ...item }: z.infer<typeof itemInput>): ItemCreate => ({ ...item, dueDate: due_date });

const text = (value: string): CallToolResult => ({ content: [{ type: 'text', text: value }] });
const json = (value: unknown): CallToolResult => text(JSON.stringify(value, null, 2));

/** Turns expected failures into tool errors the model can read and act on. */
function toolError(err: unknown): CallToolResult {
  const failure = (message: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: message }] });
  if (err instanceof NotFoundError || err instanceof InvalidOperationError || err instanceof AmbiguousMatchError) {
    return failure(err.message);
  }
  if (err instanceof ZodError) {
    return failure(`Invalid input: ${err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`);
  }
  console.error(err);
  return failure('Internal error');
}

function run(handler: () => CallToolResult): CallToolResult {
  try {
    return handler();
  } catch (err) {
    return toolError(err);
  }
}

async function runAsync(handler: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await handler();
  } catch (err) {
    return toolError(err);
  }
}

/** Compact item for list-style results. */
const brief = (item: ItemWithContext) => {
  const link = preferredLink(item);
  return {
    id: item.id,
    text: item.text,
    state: item.state,
    project: item.projectTitle,
    project_id: item.projectId,
    checklist: item.checklistTitle,
    quantity: item.quantity,
    unit: item.unit,
    due_date: item.dueDate,
    order_ref: item.orderRef,
    paid_total: item.paidTotal,
    paid_currency: item.paidCurrency,
    expected_date: item.expectedDate,
    note: item.note,
    shop: link?.shop ?? null,
    price: link?.price ?? null,
    currency: link?.currency ?? null,
    links: item.links,
  };
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const ADDITIVE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const UPDATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

export function createMcpServer(db: Db, files?: FileStore, uploads?: UploadLinks): McpServer {
  const ctx: ServiceContext = { db, actor: 'mcp', files };
  const server = new McpServer(
    { name: 'projectbench', title: 'ProjectBench', version: VERSION },
    {
      instructions:
        'ProjectBench holds personal projects with checklists (buy, clarify, todo) and notes. Refer to projects by id or title. ' +
        'If a title is ambiguous, the tool lists candidates: pick one or ask the user. Items and notes can be deleted; projects and ' +
        'checklists cannot: archive a project with update_project. Prefer marking an item done over deleting it; delete only mistakes, ' +
        'duplicates or what the user asks to remove. A project can have sub-projects (one level deep) for a self-contained part of it, ' +
        'such as ordering a prototype: create one with create_project and parent. To attach a file from disk, call start_upload and ' +
        'send the file to the link it returns.',
    },
  );

  // --- Read tools -------------------------------------------------------------

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description:
        'Compact list of projects with status, priority, due date and progress. Defaults to open projects. ' +
        'Sub-projects name their parent.',
      inputSchema: {
        status: z.enum([...PROJECT_STATUSES, 'open', 'all']).optional().describe('Defaults to open'),
        tag: z.string().optional(),
        priority: priority.optional(),
        due_before: date.optional().describe('Only projects due on or before this date'),
        query: z.string().optional().describe('Text in the title'),
        parent: projectRef.optional().describe('Only the sub-projects of this project'),
      },
      annotations: READ_ONLY,
    },
    ({ status, tag, priority: wanted, due_before, query, parent }) =>
      run(() => {
        const parentId = parent ? resolveProject(ctx, parent).id : undefined;
        return json(
          listProjects(ctx, { status, tag, q: query, parentId })
            .filter((p) => wanted === undefined || p.priority === wanted)
            .filter((p) => due_before === undefined || (p.dueDate !== null && p.dueDate <= due_before))
            .map((p) => ({
              id: p.id,
              title: p.title,
              status: p.status,
              priority: p.priority,
              due_date: p.dueDate,
              tags: p.tags,
              progress: p.progress,
              ...(p.parentId ? { parent: { id: p.parentId, title: p.parentTitle } } : {}),
            })),
        );
      }),
  );

  server.registerTool(
    'get_project',
    {
      title: 'Get project',
      description: 'The full project as Markdown: fields, checklists with item and link ids, the latest notes with their ids and attachment names.',
      inputSchema: { project: projectRef },
      annotations: READ_ONLY,
    },
    ({ project }) => run(() => text(projectMarkdown(ctx, resolveProject(ctx, project).id))),
  );

  server.registerTool(
    'search',
    {
      title: 'Search',
      description: 'Full-text search across projects (including their tags), checklist items and notes.',
      inputSchema: {
        query: z.string().min(1).max(200).describe('Words to find. #tag limits results to projects with that tag.'),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: READ_ONLY,
    },
    ({ query, limit }) => run(() => json(searchAll(ctx, query, limit))),
  );

  server.registerTool(
    'agenda',
    {
      title: 'Agenda',
      description: 'Overdue and upcoming items, projects and deliveries, plus urgent projects.',
      inputSchema: {
        days: z.number().int().min(1).max(365).optional().describe('Days to look ahead. Defaults to 7.'),
        tag: z.string().optional().describe('Only projects with this tag'),
      },
      annotations: READ_ONLY,
    },
    ({ days, tag }) =>
      run(() => {
        const a = agenda(ctx, days, tag);
        const project = (p: (typeof a.urgentProjects)[number]) => ({
          id: p.id,
          title: p.title,
          status: p.status,
          priority: p.priority,
          due_date: p.dueDate,
          progress: p.progress,
        });
        return json({
          today: a.today,
          until: a.until,
          overdue_items: a.overdueItems.map(brief),
          upcoming_items: a.upcomingItems.map(brief),
          late_deliveries: a.lateDeliveries.map(brief),
          upcoming_deliveries: a.upcomingDeliveries.map(brief),
          overdue_projects: a.overdueProjects.map(project),
          upcoming_projects: a.upcomingProjects.map(project),
          urgent_projects: a.urgentProjects.map(project),
        });
      }),
  );

  server.registerTool(
    'shopping_list',
    {
      title: 'Shopping list',
      description: 'Items still to buy or on order, with shop links, order numbers and expected dates.',
      inputSchema: {
        state: z.enum(['open', 'ordered']).optional().describe('open = still to buy, ordered = on its way. Defaults to both.'),
        shop: z.string().optional().describe("Text in the preferred link's shop name"),
        project: projectRef.optional(),
        tag: z.string().optional().describe('Only projects with this tag'),
      },
      annotations: READ_ONLY,
    },
    ({ state, shop, project, tag }) =>
      run(() => json(shoppingList(ctx, { state, shop, tag, projectId: project ? resolveProject(ctx, project).id : undefined }).map(brief))),
  );

  server.registerTool(
    'open_questions',
    {
      title: 'Open questions',
      description: 'Open "to clarify" items: what still needs deciding.',
      inputSchema: { project: projectRef.optional() },
      annotations: READ_ONLY,
    },
    ({ project }) => run(() => json(openQuestions(ctx, project ? resolveProject(ctx, project).id : undefined).map(brief))),
  );

  server.registerTool(
    'list_tags',
    {
      title: 'List tags',
      description: 'Tags in use with their project counts. Reuse these instead of inventing near-duplicates.',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () => run(() => json(listTags(ctx.db))),
  );

  // --- Write tools ------------------------------------------------------------

  server.registerTool(
    'create_project',
    {
      title: 'Create project',
      description:
        'Creates a project, optionally with starter checklists and items. With parent, it becomes a sub-project ' +
        "and starts with the parent's color, icon and tags.",
      inputSchema: {
        title: z.string().min(1),
        parent: projectRef.optional().describe('Makes the new project a sub-project of this one'),
        description: z.string().optional(),
        status: z.enum(PROJECT_STATUSES).optional(),
        priority: priority.optional(),
        due_date: date.optional(),
        tags: z.array(z.string()).max(20).optional(),
        checklists: z
          .array(z.object({ title: z.string().optional(), kind: z.enum(CHECKLIST_KINDS), items: z.array(itemInput).max(200).optional() }))
          .max(20)
          .optional(),
      },
      annotations: ADDITIVE,
    },
    ({ due_date, checklists, parent, ...fields }) =>
      run(() => {
        const project = createProjectWithChecklists(
          ctx,
          { ...fields, dueDate: due_date, parentId: parent ? resolveProject(ctx, parent).id : undefined },
          checklists?.map((list) => ({ ...list, items: list.items?.map(toItem) })),
        );
        return text(projectMarkdown(ctx, project.id));
      }),
  );

  server.registerTool(
    'update_project',
    {
      title: 'Update project',
      description:
        'Changes project fields. Set status to archived to archive it. Null clears a due date, description, color or icon. ' +
        'Set parent to move it under another project, or null to make it a project of its own again.',
      inputSchema: {
        project: projectRef,
        title: z.string().min(1).optional(),
        description: z.string().nullable().optional(),
        status: z.enum(PROJECT_STATUSES).optional(),
        priority: priority.optional(),
        due_date: date.nullable().optional(),
        color: z.enum(PROJECT_COLORS).nullable().optional(),
        icon: z.enum(PROJECT_ICONS).nullable().optional(),
        tags: z.array(z.string()).max(20).optional().describe('Replaces all tags'),
        parent: projectRef.nullable().optional().describe('Project to make this a sub-project of; null detaches it'),
      },
      annotations: UPDATE,
    },
    ({ project, due_date, parent, ...fields }) =>
      run(() => {
        const { id } = resolveProject(ctx, project);
        const parentId = parent === undefined || parent === null ? parent : resolveProject(ctx, parent).id;
        updateProject(ctx, id, { ...fields, dueDate: due_date, parentId });
        return text(projectMarkdown(ctx, id));
      }),
  );

  server.registerTool(
    'add_items',
    {
      title: 'Add items',
      description:
        'Adds items to a checklist, named by title or kind ("buy", "clarify", "todo"). Creates the checklist if the project has no match.',
      inputSchema: {
        project: projectRef,
        checklist: z.string().min(1).describe('Checklist id, title or kind'),
        kind: z.enum(CHECKLIST_KINDS).optional().describe('Kind for a new checklist with a custom title'),
        items: z.array(itemInput).min(1).max(200),
      },
      annotations: ADDITIVE,
    },
    ({ project, checklist, kind, items }) =>
      run(() => {
        const result = addItemsToProject(ctx, project, checklist, items.map(toItem), kind);
        return json({
          project: result.project,
          checklist: { id: result.checklist.id, title: result.checklist.title, kind: result.checklist.kind, created: result.checklistCreated },
          items: result.items.map((i) => ({ id: i.id, text: i.text, state: i.state, links: i.links })),
        });
      }),
  );

  server.registerTool(
    'update_item',
    {
      title: 'Update item',
      description:
        'Changes a checklist item: mark it ordered or done, record an order number or delivery date, answer a clarify item in its note, ' +
        `or move it to another checklist or position. State is one of ${ITEM_STATES.join(', ')}; ordered only works on buy lists.`,
      inputSchema: {
        item_id: z.string().min(1),
        ...itemChange,
        position: z.number().int().min(0).optional().describe('Index among the items of its (new) checklist; 0 is the top'),
        text: z.string().min(1).optional(),
        quantity: z.number().positive().nullable().optional(),
        unit: z.string().nullable().optional(),
        note: z.string().nullable().optional().describe(ITEM_NOTE),
      },
      annotations: UPDATE,
    },
    ({ item_id, ...change }) => run(() => json(changeItems(ctx, [item_id], toChange(change))[0])),
  );

  server.registerTool(
    'update_items',
    {
      title: 'Update items',
      description:
        'Applies the same change to several items at once, all or nothing: for example mark everything of one order as ordered with its ' +
        'order number, total and expected date, or move items to another checklist.',
      inputSchema: {
        item_ids: z.array(z.string().min(1)).min(1).max(200),
        ...itemChange,
      },
      annotations: UPDATE,
    },
    ({ item_ids, ...change }) =>
      run(() => json(changeItems(ctx, item_ids, toChange(change)).map((i) => ({ id: i.id, text: i.text, state: i.state, checklist_id: i.checklistId })))),
  );

  server.registerTool(
    'delete_items',
    {
      title: 'Delete items',
      description:
        'Deletes checklist items and their shop links, all or nothing. For finished items use update_item with state done instead; ' +
        'delete only mistakes, duplicates or items the user wants gone.',
      inputSchema: { item_ids: z.array(z.string().min(1)).min(1).max(200) },
      annotations: DESTRUCTIVE,
    },
    ({ item_ids }) => run(() => json({ deleted: deleteItems(ctx, item_ids) })),
  );

  server.registerTool(
    'set_item_links',
    {
      title: 'Set item links',
      description:
        "Adds or removes an item's shop links, or replaces all of them. Use replace alone, or add and remove together. Link ids are in get_project.",
      inputSchema: {
        item_id: z.string().min(1),
        replace: z.array(linkInput).max(20).optional().describe('Replaces all links'),
        add: z.array(linkInput).max(20).optional(),
        remove: z.array(z.string()).max(50).optional().describe('Link ids to remove'),
      },
      annotations: { ...UPDATE, destructiveHint: true },
    },
    ({ item_id, ...change }) => run(() => json(setItemLinks(ctx, item_id, change))),
  );

  server.registerTool(
    'add_note',
    {
      title: 'Add note',
      description: "Appends a note to the project's timeline.",
      inputSchema: { project: projectRef, body: z.string().min(1).describe('Markdown') },
      annotations: ADDITIVE,
    },
    ({ project, body }) => run(() => json(addNote(ctx, resolveProject(ctx, project).id, { body }))),
  );

  server.registerTool(
    'list_notes',
    {
      title: 'List notes',
      description: "A project's notes in full, newest first. get_project shows only the latest 10; page back with offset.",
      inputSchema: {
        project: projectRef,
        limit: z.number().int().min(1).max(100).optional().describe('Defaults to 20'),
        offset: z.number().int().min(0).optional(),
      },
      annotations: READ_ONLY,
    },
    ({ project, limit, offset }) => run(() => json(listNotes(ctx, resolveProject(ctx, project).id, limit ?? 20, offset ?? 0).map(noteOut))),
  );

  server.registerTool(
    'get_note',
    {
      title: 'Get note',
      description: 'One note in full, for example a note search found. Note ids are in get_project, list_notes and search.',
      inputSchema: { note_id: z.string().min(1) },
      annotations: READ_ONLY,
    },
    ({ note_id }) => run(() => json(noteOut(getNote(ctx, note_id)))),
  );

  server.registerTool(
    'update_note',
    {
      title: 'Update note',
      description: "Replaces a note's text or pins it to the top of the timeline.",
      inputSchema: {
        note_id: z.string().min(1),
        body: z.string().min(1).optional().describe('Markdown. Replaces the whole note.'),
        pinned: z.boolean().optional(),
      },
      annotations: UPDATE,
    },
    ({ note_id, ...change }) => run(() => json(noteOut(updateNote(ctx, note_id, change)))),
  );

  server.registerTool(
    'delete_note',
    {
      title: 'Delete note',
      description: "Deletes a note. Its attachments stay in the project's files.",
      inputSchema: { note_id: z.string().min(1) },
      annotations: DESTRUCTIVE,
    },
    ({ note_id }) =>
      run(() => {
        const { id, body } = getNote(ctx, note_id);
        deleteNote(ctx, id);
        return json({ deleted: { id, body } });
      }),
  );

  server.registerTool(
    'get_attachment',
    {
      title: 'Get attachment',
      description:
        'Reads an attachment. Images come back resized, PDFs and text files as text, other files as details only. Attachment ids are in get_project.',
      inputSchema: { attachment_id: z.string().min(1) },
      annotations: READ_ONLY,
    },
    ({ attachment_id }) =>
      runAsync(async () => {
        const content = await readAttachmentContent(ctx, attachment_id);
        const info = attachmentInfo(content.attachment);
        if (content.kind === 'image') {
          return {
            content: [
              { type: 'text', text: JSON.stringify(info, null, 2) },
              { type: 'image', data: content.base64, mimeType: content.mime },
            ],
          };
        }
        if (content.kind === 'text') {
          const details = JSON.stringify(content.pages === undefined ? info : { ...info, pages: content.pages }, null, 2);
          return {
            content: [
              { type: 'text', text: details },
              { type: 'text', text: content.text || 'This file contains no readable text.' },
            ],
          };
        }
        return json({ ...info, content: 'This file type cannot be shown here.' });
      }),
  );

  server.registerTool(
    'add_attachment',
    {
      title: 'Add attachment',
      description:
        'Attaches a file of up to 50 MB to a project, optionally on a note or item. Give a public http(s) url or base64 data with a filename. ' +
        'Use base64 only for small content you wrote yourself; for a file on disk use start_upload instead.',
      inputSchema: {
        project: projectRef,
        url: z.string().max(2000).optional().describe('Public http(s) URL to download. Private addresses are refused.'),
        base64: z.string().optional().describe('File content as base64'),
        filename: z.string().min(1).max(255).optional().describe('Required with base64. Derived from the URL if omitted.'),
        note_id: z.string().min(1).optional(),
        item_id: z.string().min(1).optional(),
        caption: z.string().max(500).optional(),
      },
      annotations: { ...ADDITIVE, openWorldHint: true },
    },
    ({ project, note_id, item_id, ...source }) =>
      runAsync(async () =>
        json(attachmentInfo(await addAttachmentFrom(ctx, resolveProject(ctx, project).id, { ...source, noteId: note_id, itemId: item_id }))),
      ),
  );

  if (uploads) {
    server.registerTool(
      'start_upload',
      {
        title: 'Start upload',
        description:
          'Prepares attaching a local file of up to 50 MB to a project, optionally on a note or item. Returns a one-time upload link, ' +
          'valid for 15 minutes, and a curl command: run it with the path of the file to send the file itself, never its base64. ' +
          'The response to the upload is the new attachment. Call once per file.',
        inputSchema: {
          project: projectRef,
          filename: z.string().min(1).max(255).describe('Name to store the file under, with its extension'),
          note_id: z.string().min(1).optional(),
          item_id: z.string().min(1).optional(),
          caption: z.string().max(500).optional(),
        },
        annotations: ADDITIVE,
      },
      ({ project, filename, note_id, item_id, caption }) =>
        run(() => {
          if (!files) throw new InvalidOperationError('File storage is not configured');
          const target = { projectId: resolveProject(ctx, project).id, filename, noteId: note_id, itemId: item_id, caption };
          assertAttachmentTargets(ctx.db, target.projectId, target);
          const { url, expiresAt } = uploads.create(target);
          return json({
            upload_url: url,
            method: 'PUT',
            expires_at: expiresAt,
            max_bytes: MAX_UPLOAD_BYTES,
            command: `curl -sS -T <path-to-file> '${url}'`,
          });
        }),
    );
  }

  return server;
}

/** Handles one MCP request. The server is stateless, so each request gets its own instance. */
export async function handleMcpRequest(db: Db, request: Request, files?: FileStore, uploads?: UploadLinks): Promise<Response> {
  const server = createMcpServer(db, files, uploads);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
