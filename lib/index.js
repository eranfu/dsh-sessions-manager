// src/index.js
import { mkdir as mkdir9, readdir as readdir4, rename as rename9, stat as stat5, unlink as unlink2, writeFile as writeFile10 } from "node:fs/promises";
import { basename as basename2, dirname as dirname3, join as join11 } from "node:path";
import { readFileSync as readFileSync6 } from "node:fs";
import { homedir as homedir7 } from "node:os";

// src/markdown.js
var MAX_TOOL_ARG = 200;
function isoTime(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  try {
    return new Date(value).toISOString();
  } catch {
    return null;
  }
}
function yamlString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, "\\n")}"`;
}
function blocksOf(value) {
  return Array.isArray(value) ? value.filter((b) => b && typeof b === "object") : [];
}
function textFromBlocks(blocks) {
  const parts = [];
  for (const block of blocks) {
    if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.join("\n\n").trim();
}
function imageCountOf(blocks) {
  let count = 0;
  for (const block of blocks) if (block.type === "image") count++;
  return count;
}
function reasoningFromBlocks(blocks) {
  const parts = [];
  for (const block of blocks) {
    if (block.type === "reasoning" && typeof block.text === "string" && block.text.trim()) parts.push(block.text.trim());
  }
  return parts.join("\n\n");
}
function summarizeToolArguments(name2, rawArguments) {
  let parsed = null;
  if (typeof rawArguments === "string") {
    try {
      parsed = JSON.parse(rawArguments);
    } catch {
      parsed = null;
    }
  } else if (rawArguments && typeof rawArguments === "object") {
    parsed = rawArguments;
  }
  if (parsed === null) return typeof rawArguments === "string" ? rawArguments.slice(0, MAX_TOOL_ARG) : "";
  if (typeof parsed !== "object") return String(parsed).slice(0, MAX_TOOL_ARG);
  const preferred = ["command", "file_path", "path", "query", "url", "pattern"];
  for (const key of preferred) {
    if (typeof parsed[key] === "string" && parsed[key].trim()) return parsed[key];
  }
  const keys = Object.keys(parsed);
  if (keys.length === 0) return "";
  const rest = {};
  for (const key of keys.slice(0, 6)) {
    const value = parsed[key];
    rest[key] = typeof value === "string" ? value : JSON.stringify(value);
  }
  return JSON.stringify(rest).slice(0, MAX_TOOL_ARG);
}
function createMarkdownFold(out, header, options) {
  const includeReasoning = options.includeReasoning === true;
  const includeToolResults = options.includeToolResults === true;
  let title = typeof header.title === "string" && header.title.trim() ? header.title.trim() : null;
  let turn = null;
  return {
    get title() {
      return title;
    },
    // The last session/title event wins — DSH may retitle a session later on.
    add(events) {
      const list = Array.isArray(events) ? events : [];
      for (const ev of list) {
        if (!ev || typeof ev !== "object") continue;
        const data = ev.data && typeof ev.data === "object" ? ev.data : {};
        const type = ev.type;
        if (type === "session/title" && data && typeof data.title === "string" && data.title.trim()) {
          title = data.title.trim();
          continue;
        }
        if (type === "turn/start") {
          const next = Number.isInteger(data.turn) ? data.turn : null;
          if (next !== null && next !== turn) {
            turn = next;
            out.push("", `## \u7B2C ${turn} \u8F6E`);
          }
          continue;
        }
        if (type === "user/message") {
          const blocks = blocksOf(data.content);
          const text = textFromBlocks(blocks);
          const images = imageCountOf(blocks);
          if (!text && images === 0) continue;
          out.push("", "### \u7528\u6237", "");
          if (text) out.push(text);
          for (let i = 0; i < images; i++) out.push("", `![\u56FE\u7247 ${i + 1}](attachment)`);
          continue;
        }
        if (type === "assistant/message") {
          const message = data.message && typeof data.message === "object" ? data.message : {};
          const blocks = blocksOf(message.content);
          const text = textFromBlocks(blocks);
          const reasoning = includeReasoning ? reasoningFromBlocks(blocks) : "";
          if (!text && !reasoning) continue;
          out.push("", "### \u52A9\u624B", "");
          if (reasoning) out.push("> \u601D\u8003\uFF1A" + reasoning.split("\n").join("\n> "), "");
          if (text) out.push(text);
          continue;
        }
        if (type === "tool/call") {
          const name2 = typeof data.name === "string" && data.name ? data.name : "tool";
          const summary = summarizeToolArguments(name2, data.arguments);
          out.push("", `### \u5DE5\u5177\u8C03\u7528\uFF1A\`${name2}\``, "");
          out.push(summary ? "```\n" + summary + "\n```" : "\uFF08\u65E0\u53C2\u6570\uFF09");
          continue;
        }
        if (type === "tool/result" && includeToolResults) {
          const message = data.message && typeof data.message === "object" ? data.message : {};
          const blocks = blocksOf(message.content);
          let text = "";
          for (const block of blocks) {
            if (block.type === "tool-result") text = textFromBlocks(blocksOf(block.content));
          }
          if (text) out.push("", "<details><summary>\u5DE5\u5177\u7ED3\u679C</summary>", "", "```\n" + text.slice(0, 2e3) + "\n```", "", "</details>");
        }
      }
    }
  };
}
function createSessionMarkdownBuilder(meta, options = {}) {
  const header = meta && typeof meta === "object" ? meta : {};
  const body = [];
  const fold = createMarkdownFold(body, header, options);
  return {
    addEvents(events) {
      fold.add(events);
    },
    finish(metaOverride) {
      const effective = metaOverride && typeof metaOverride === "object" ? metaOverride : header;
      const title = fold.title;
      const front = ["---"];
      if (title) front.push(`title: ${yamlString(title)}`);
      if (typeof effective.id === "string" && effective.id) front.push(`sessionId: ${yamlString(effective.id)}`);
      if (typeof effective.cwd === "string" && effective.cwd) front.push(`cwd: ${yamlString(effective.cwd)}`);
      const created = isoTime(effective.createdAt);
      if (created) front.push(`createdAt: ${created}`);
      const exported = isoTime(options.exportedAt);
      if (exported) front.push(`exportedAt: ${exported}`);
      front.push("---");
      const doc = [front.join("\n")];
      if (title) doc.push("", `# ${title}`);
      doc.push(...body, "");
      return doc.join("\n");
    }
  };
}

// src/star-index.js
import { mkdir, rename, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var STAR_SCHEMA_VERSION = 3;
var DEFAULT_STAR_DIR = join(homedir(), ".dsh", "sessions-manager");
function isSafeSessionId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\\/\0]/.test(value) && value !== "." && value !== "..";
}
function normalizeStarStore(raw) {
  const legacy = Array.isArray(raw) ? raw : null;
  const source = legacy || (raw && typeof raw === "object" ? raw : null);
  const ids = source && Array.isArray(source.starredSessionIds) ? source.starredSessionIds : legacy || [];
  const clean = [];
  const seen = /* @__PURE__ */ new Set();
  for (const id of ids) {
    if (!isSafeSessionId(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
  }
  return { schemaVersion: STAR_SCHEMA_VERSION, starredSessionIds: clean };
}
function createStarIndex(options = {}) {
  const dir = options.dir || process.env.DSH_SESSIONS_MANAGER_STAR_DIR || DEFAULT_STAR_DIR;
  const indexPath = options.indexPath || join(dir, "star.json");
  let mutation = Promise.resolve();
  async function read() {
    try {
      return normalizeStarStore(JSON.parse(readFileSync(indexPath, "utf8")));
    } catch {
      return normalizeStarStore(null);
    }
  }
  async function write(store) {
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.star-${process.pid}-${Date.now()}.tmp`);
    await writeFile(tmp, JSON.stringify(normalizeStarStore(store), null, 2), { encoding: "utf8", mode: 384 });
    await rename(tmp, indexPath);
  }
  function mutate(mutator) {
    const operation = mutation.then(async () => {
      const store = await read();
      const result = await mutator(store);
      await write(store);
      return result;
    });
    mutation = operation.catch(() => {
    });
    return operation;
  }
  function setStarred(ids, starred) {
    const wanted = (Array.isArray(ids) ? ids : []).filter(isSafeSessionId).map(String);
    return mutate((store) => {
      const set = new Set(store.starredSessionIds);
      for (const id of wanted) {
        if (starred) set.add(id);
        else set.delete(id);
      }
      store.starredSessionIds = [...set];
      return store.starredSessionIds;
    });
  }
  function removeIds(ids) {
    return setStarred(ids, false);
  }
  async function has(id) {
    await mutation;
    let raw;
    try {
      raw = JSON.parse(readFileSync(indexPath, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
    const ids = Array.isArray(raw) ? raw : raw?.starredSessionIds;
    if (!Array.isArray(ids) || !ids.every(isSafeSessionId)) throw new Error("Invalid star index");
    return ids.includes(id);
  }
  return { read, has, write, mutate, setStarred, removeIds, indexPath, dir };
}

// src/workspace-directory.js
function workspaceAccount(registry) {
  const paths = /* @__PURE__ */ new Set(), owners = /* @__PURE__ */ new Map();
  for (const workspace of registry.list()) {
    paths.add(workspace.path);
    for (const id of workspace.sessionIds || []) owners.set(String(id), workspace);
  }
  return {
    owners,
    describe(id, cwd) {
      const owner = owners.get(id);
      const gone = !owner && !!cwd && !paths.has(cwd);
      return {
        workspacePath: owner?.path ?? (gone ? cwd : null),
        workspaceTitle: owner?.title || null,
        workspaceGone: gone,
        hasWorkspace: !!owner || gone
      };
    }
  };
}
async function sessionDirectory({ archived, account, persistence, live, history = false, knownParents = /* @__PURE__ */ new Map() }) {
  const observations = /* @__PURE__ */ new Map();
  async function observe(id) {
    if (!observations.has(id)) {
      let e = await persistence.statSession(id);
      if (!e) {
        const s = live?.get?.(id);
        if (s?.header) e = { id, header: s.header };
      }
      if (e && e.id !== id) throw new Error("Unexpected session header identity");
      observations.set(id, e);
    }
    return observations.get(id);
  }
  if (history || !archived.size) {
    for (const e of await persistence.listEntries()) observations.set(e.id, e);
    for (const s of live?.list?.() || []) {
      const id = String(s.id);
      observations.set(id, { ...observations.get(id) || { id, header: s.header || { id } }, live: true });
    }
    return { entries: [...observations.values()], directoryComplete: true };
  }
  const entries = [], allowed = /* @__PURE__ */ new Map(), blocked = /* @__PURE__ */ new Map();
  function previouslyBlocked(id) {
    const path = /* @__PURE__ */ new Set();
    let cursor = id;
    while (cursor && !blocked.has(cursor) && !archived.has(cursor) && knownParents.has(cursor) && !path.has(cursor)) {
      path.add(cursor);
      cursor = knownParents.get(cursor);
    }
    const deny = archived.has(cursor) || blocked.get(cursor) === true || path.has(cursor);
    for (const seen of path) blocked.set(seen, deny);
    return deny;
  }
  async function visible(id) {
    const trail = /* @__PURE__ */ new Set();
    let cursor = id, admitted = false;
    while (cursor && !trail.has(cursor)) {
      if (archived.has(cursor)) break;
      if (allowed.has(cursor)) {
        admitted = allowed.get(cursor);
        break;
      }
      trail.add(cursor);
      if (previouslyBlocked(cursor)) break;
      const e = await observe(cursor);
      if (!e?.header) break;
      cursor = e.header.parentSession;
      if (!cursor) admitted = true;
    }
    for (const seen of trail) allowed.set(seen, admitted);
    return admitted;
  }
  for (const id of /* @__PURE__ */ new Set([...knownParents.keys(), ...account.owners.keys()])) {
    if (!await visible(id)) continue;
    const item = await observe(id);
    if (item) entries.push(item);
  }
  return { entries, directoryComplete: false };
}

// src/visible-source.js
function visibleSource(resolve) {
  let observed = false;
  function current() {
    const service = resolve();
    if (service == null && !observed) return null;
    observed = true;
    if (service?.contract !== "visible-session-directory/v1" || typeof service.capture !== "function") {
      throw new Error("Visible session directory unavailable");
    }
    return service;
  }
  function capture(service) {
    const frame = service.capture();
    if (!Array.isArray(frame?.rows) || typeof frame.confirm !== "function") throw new Error("Invalid visible directory snapshot");
    const confirm = () => {
      if (current() !== service) throw new Error("Visible directory provider changed");
      if (frame.confirm() !== void 0) throw new Error("Visible directory confirmation must be synchronous");
    };
    confirm();
    const ids = /* @__PURE__ */ new Set();
    const entries = frame.rows.map((row) => {
      const header = row?.header, id = header?.id;
      if (typeof id !== "string" || !id || ids.has(id)) throw new Error("Invalid visible directory identity");
      ids.add(id);
      return { id, header };
    });
    confirm();
    return { entries, confirm };
  }
  return { current, capture };
}

// src/tag-index.js
import { mkdir as mkdir2, rename as fsRename, writeFile as writeFile2 } from "node:fs/promises";
import { readFileSync as readFileSync2 } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
var TAG_SCHEMA_VERSION = 4;
var MAX_TAGS = 200;
var MAX_TAGS_PER_SESSION = 10;
var MAX_TAG_NAME = 24;
var DEFAULT_TAG_DIR = join2(homedir2(), ".dsh", "sessions-manager");
var TAG_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
function randomSuffix() {
  const bytes = randomBytes(8);
  let out = "";
  for (const b of bytes) out += TAG_ID_ALPHABET[b % TAG_ID_ALPHABET.length];
  return out;
}
function isSafeSessionId2(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\\/\0]/.test(value) && value !== "." && value !== "..";
}
function isSafeTagId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 64 && !/[\\/\0]/.test(value);
}
function tagError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  throw error;
}
function normalizeTagName(value) {
  if (typeof value !== "string") return null;
  const name2 = value.trim();
  if (!name2 || /[\\/\0]/.test(name2)) return null;
  if (Array.from(name2).length > MAX_TAG_NAME) return null;
  return name2;
}
function nameKey(name2) {
  return name2.toLocaleLowerCase();
}
function normalizeTagStore(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  const tags = [];
  const ids = /* @__PURE__ */ new Set();
  const names = /* @__PURE__ */ new Set();
  for (const item of source && Array.isArray(source.tags) ? source.tags : []) {
    if (!item || typeof item !== "object") continue;
    if (!isSafeTagId(item.id) || ids.has(item.id)) continue;
    const name2 = normalizeTagName(item.name);
    if (name2 === null) continue;
    const key = nameKey(name2);
    if (names.has(key)) continue;
    ids.add(item.id);
    names.add(key);
    const createdAt = Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : 0;
    tags.push({ id: item.id, name: name2, createdAt });
    if (tags.length >= MAX_TAGS) break;
  }
  const assignments = {};
  const rawAssignments = source && source.assignments && typeof source.assignments === "object" && !Array.isArray(source.assignments) ? source.assignments : null;
  if (rawAssignments) {
    for (const [sid, value] of Object.entries(rawAssignments)) {
      if (!isSafeSessionId2(sid) || !Array.isArray(value)) continue;
      const kept = [];
      const seen = /* @__PURE__ */ new Set();
      for (const tagId of value) {
        if (!ids.has(tagId) || seen.has(tagId)) continue;
        seen.add(tagId);
        kept.push(tagId);
        if (kept.length >= MAX_TAGS_PER_SESSION) break;
      }
      if (kept.length) assignments[sid] = kept;
    }
  }
  return { schemaVersion: TAG_SCHEMA_VERSION, tags, assignments };
}
function createTagIndex(options = {}) {
  const dir = options.dir || process.env.DSH_SESSIONS_MANAGER_STAR_DIR || DEFAULT_TAG_DIR;
  const indexPath = options.indexPath || join2(dir, "tags.json");
  let mutation = Promise.resolve();
  async function read() {
    try {
      return normalizeTagStore(JSON.parse(readFileSync2(indexPath, "utf8")));
    } catch {
      return normalizeTagStore(null);
    }
  }
  async function write(store) {
    await mkdir2(dir, { recursive: true });
    const tmp = join2(dir, `.tags-${process.pid}-${Date.now()}.tmp`);
    await writeFile2(tmp, JSON.stringify(normalizeTagStore(store), null, 2), { encoding: "utf8", mode: 384 });
    await fsRename(tmp, indexPath);
  }
  function mutate(mutator) {
    const operation = mutation.then(async () => {
      const store = await read();
      const result = await mutator(store);
      await write(store);
      return result;
    });
    mutation = operation.catch(() => {
    });
    return operation;
  }
  function newTagId(store) {
    for (let i = 0; i < 16; i++) {
      const id = `t_${randomSuffix()}`;
      if (!store.tags.some((t) => t.id === id)) return id;
    }
    return tagError("\u65E0\u6CD5\u751F\u6210\u6807\u7B7E id\uFF08\u968F\u673A\u78B0\u649E\u5F02\u5E38\uFF09", 500, "DSM_TAG_ID_COLLISION");
  }
  async function create(rawName) {
    const name2 = normalizeTagName(rawName);
    if (name2 === null) tagError(`\u6807\u7B7E\u540D\u65E0\u6548\uFF08\u975E\u7A7A\u3001\u4E0D\u542B\u659C\u6760\u3001\u4E0D\u8D85\u8FC7 ${MAX_TAG_NAME} \u4E2A\u5B57\u7B26\uFF09`, 400, "DSM_TAG_NAME_INVALID");
    const key = nameKey(name2);
    return mutate((store) => {
      if (store.tags.some((t) => nameKey(t.name) === key)) tagError("\u540C\u540D\u6807\u7B7E\u5DF2\u5B58\u5728", 409, "DSM_TAG_EXISTS");
      if (store.tags.length >= MAX_TAGS) tagError(`\u6807\u7B7E\u603B\u6570\u5DF2\u8FBE\u4E0A\u9650\uFF08${MAX_TAGS}\uFF09`, 409, "DSM_TAG_LIMIT");
      const tag = { id: newTagId(store), name: name2, createdAt: Date.now() };
      store.tags.push(tag);
      return tag;
    });
  }
  async function rename10(id, rawName) {
    const name2 = normalizeTagName(rawName);
    if (name2 === null) tagError(`\u6807\u7B7E\u540D\u65E0\u6548\uFF08\u975E\u7A7A\u3001\u4E0D\u542B\u659C\u6760\u3001\u4E0D\u8D85\u8FC7 ${MAX_TAG_NAME} \u4E2A\u5B57\u7B26\uFF09`, 400, "DSM_TAG_NAME_INVALID");
    const key = nameKey(name2);
    return mutate((store) => {
      const tag = store.tags.find((t) => t.id === id);
      if (!tag) tagError("\u6807\u7B7E\u4E0D\u5B58\u5728", 404, "DSM_TAG_NOT_FOUND");
      if (store.tags.some((t) => t.id !== tag.id && nameKey(t.name) === key)) tagError("\u540C\u540D\u6807\u7B7E\u5DF2\u5B58\u5728", 409, "DSM_TAG_EXISTS");
      tag.name = name2;
      return tag;
    });
  }
  async function merge(fromId, toId) {
    if (!isSafeTagId(fromId) || !isSafeTagId(toId) || fromId === toId) {
      tagError("\u5408\u5E76\u7684\u6E90/\u76EE\u6807\u6807\u7B7E\u65E0\u6548\u6216\u76F8\u540C", 400, "DSM_TAG_INVALID");
    }
    return mutate((store) => {
      if (!store.tags.some((t) => t.id === fromId) || !store.tags.some((t) => t.id === toId)) {
        tagError("\u6807\u7B7E\u4E0D\u5B58\u5728", 404, "DSM_TAG_NOT_FOUND");
      }
      for (const [sid, list2] of Object.entries(store.assignments)) {
        if (!list2.includes(fromId)) continue;
        const merged = [...new Set(list2.filter((x) => x !== fromId).concat(toId))];
        store.assignments[sid] = merged.slice(0, MAX_TAGS_PER_SESSION);
      }
      store.tags = store.tags.filter((t) => t.id !== fromId);
      return { merged: true };
    });
  }
  function removeTag(id) {
    return mutate((store) => {
      if (isSafeTagId(id)) {
        store.tags = store.tags.filter((t) => t.id !== id);
        for (const [sid, list2] of Object.entries(store.assignments)) {
          const kept = list2.filter((x) => x !== id);
          if (kept.length) store.assignments[sid] = kept;
          else delete store.assignments[sid];
        }
      }
      return { removed: true };
    });
  }
  async function setTags(sessionId, tagIds) {
    if (!isSafeSessionId2(sessionId)) tagError("\u65E0\u6548\u7684 sessionId", 400, "DSM_TAG_SESSION_INVALID");
    if (!Array.isArray(tagIds)) tagError("tagIds \u5FC5\u987B\u662F\u6570\u7EC4", 400, "DSM_TAG_IDS_INVALID");
    const seen = /* @__PURE__ */ new Set();
    const wanted = [];
    for (const v of tagIds) {
      if (!isSafeTagId(v)) tagError("\u65E0\u6548\u7684\u6807\u7B7E id", 400, "DSM_TAG_UNKNOWN");
      if (seen.has(v)) continue;
      seen.add(v);
      wanted.push(v);
    }
    if (wanted.length > MAX_TAGS_PER_SESSION) tagError(`\u5355\u4E2A\u4F1A\u8BDD\u6700\u591A ${MAX_TAGS_PER_SESSION} \u4E2A\u6807\u7B7E`, 409, "DSM_TAG_LIMIT");
    return mutate((store) => {
      const known = new Set(store.tags.map((t) => t.id));
      const unknown = wanted.filter((id) => !known.has(id));
      if (unknown.length) tagError(`\u672A\u77E5\u7684\u6807\u7B7E id\uFF1A${unknown.join("\u3001")}`, 400, "DSM_TAG_UNKNOWN");
      if (wanted.length) store.assignments[sessionId] = [...wanted];
      else delete store.assignments[sessionId];
      return store.assignments;
    });
  }
  function removeIds(ids) {
    const wanted = (Array.isArray(ids) ? ids : []).filter(isSafeSessionId2);
    return mutate((store) => {
      for (const sid of wanted) delete store.assignments[sid];
      return store.assignments;
    });
  }
  async function list() {
    const store = await read();
    return { tags: store.tags, assignments: store.assignments };
  }
  return { read, write, mutate, list, create, rename: rename10, merge, removeTag, setTags, removeIds, indexPath, dir };
}

// src/saved-filters.js
import { mkdir as mkdir3, rename as rename2, writeFile as writeFile3 } from "node:fs/promises";
import { readFileSync as readFileSync3 } from "node:fs";
import { randomBytes as randomBytes2 } from "node:crypto";
import { homedir as homedir3 } from "node:os";
import { join as join3 } from "node:path";
var FILTER_SCHEMA_VERSION = 1;
var MAX_FILTERS = 20;
var MAX_FILTER_NAME = 40;
var MAX_FILTER_JSON = 2048;
var DEFAULT_FILTER_DIR = join3(homedir3(), ".dsh", "sessions-manager");
var FILTER_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
function randomSuffix2() {
  const bytes = randomBytes2(8);
  let out = "";
  for (const b of bytes) out += FILTER_ID_ALPHABET[b % FILTER_ID_ALPHABET.length];
  return out;
}
function isSafeFilterId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 64 && !/[\\/\0]/.test(value);
}
function filterError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  throw error;
}
function normalizeFilterName(value) {
  if (typeof value !== "string") return null;
  const name2 = value.trim();
  if (!name2 || /[\\/\0]/.test(name2)) return null;
  if (Array.from(name2).length > MAX_FILTER_NAME) return null;
  return name2;
}
function nameKey2(name2) {
  return name2.toLocaleLowerCase();
}
function normalizeFiltersPayload(value) {
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return null;
  }
  if (typeof serialized !== "string" || serialized.length > MAX_FILTER_JSON) return null;
  try {
    return JSON.parse(serialized);
  } catch {
    return null;
  }
}
function normalizeFilterStore(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  const items = [];
  const ids = /* @__PURE__ */ new Set();
  const names = /* @__PURE__ */ new Set();
  for (const item of source && Array.isArray(source.items) ? source.items : []) {
    if (!item || typeof item !== "object") continue;
    if (!isSafeFilterId(item.id) || ids.has(item.id)) continue;
    const name2 = normalizeFilterName(item.name);
    if (name2 === null) continue;
    const key = nameKey2(name2);
    if (names.has(key)) continue;
    const filters = normalizeFiltersPayload(item.filters);
    if (filters === null) continue;
    ids.add(item.id);
    names.add(key);
    const createdAt = Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : 0;
    items.push({ id: item.id, name: name2, filters, createdAt });
    if (items.length >= MAX_FILTERS) break;
  }
  return { schemaVersion: FILTER_SCHEMA_VERSION, items };
}
function createSavedFilters(options = {}) {
  const dir = options.dir || process.env.DSH_SESSIONS_MANAGER_STAR_DIR || DEFAULT_FILTER_DIR;
  const indexPath = options.indexPath || join3(dir, "saved-filters.json");
  let mutation = Promise.resolve();
  async function read() {
    try {
      return normalizeFilterStore(JSON.parse(readFileSync3(indexPath, "utf8")));
    } catch {
      return normalizeFilterStore(null);
    }
  }
  async function write(store) {
    await mkdir3(dir, { recursive: true });
    const tmp = join3(dir, `.saved-filters-${process.pid}-${Date.now()}.tmp`);
    await writeFile3(tmp, JSON.stringify(normalizeFilterStore(store), null, 2), { encoding: "utf8", mode: 384 });
    await rename2(tmp, indexPath);
  }
  function mutate(mutator) {
    const operation = mutation.then(async () => {
      const store = await read();
      const result = await mutator(store);
      await write(store);
      return result;
    });
    mutation = operation.catch(() => {
    });
    return operation;
  }
  function newFilterId(store) {
    for (let i = 0; i < 16; i++) {
      const id = `f_${randomSuffix2()}`;
      if (!store.items.some((t) => t.id === id)) return id;
    }
    return filterError("\u65E0\u6CD5\u751F\u6210\u7B5B\u9009 id\uFF08\u968F\u673A\u78B0\u649E\u5F02\u5E38\uFF09", 500, "DSM_FILTER_ID_COLLISION");
  }
  async function save(rawName, filters) {
    const name2 = normalizeFilterName(rawName);
    if (name2 === null) filterError(`\u7B5B\u9009\u540D\u65E0\u6548\uFF08\u975E\u7A7A\u3001\u4E0D\u542B\u659C\u6760\u3001\u4E0D\u8D85\u8FC7 ${MAX_FILTER_NAME} \u4E2A\u5B57\u7B26\uFF09`, 400, "DSM_FILTER_NAME_INVALID");
    let serialized;
    try {
      serialized = JSON.stringify(filters);
    } catch {
      serialized = void 0;
    }
    if (typeof serialized !== "string") filterError("\u7B5B\u9009\u6761\u4EF6\u5FC5\u987B\u662F\u53EF JSON \u5E8F\u5217\u5316\u7684\u6570\u636E", 400, "DSM_FILTER_INVALID");
    if (serialized === "null") filterError("\u7B5B\u9009\u6761\u4EF6\u4E0D\u80FD\u4E3A null", 400, "DSM_FILTER_INVALID");
    if (serialized.length > MAX_FILTER_JSON) filterError(`\u7B5B\u9009\u6761\u4EF6\u8FC7\u5927\uFF08\u5E8F\u5217\u5316\u540E\u6700\u591A ${MAX_FILTER_JSON} \u5B57\u7B26\uFF09`, 400, "DSM_FILTER_TOO_LARGE");
    const payload = JSON.parse(serialized);
    const key = nameKey2(name2);
    return mutate((store) => {
      if (store.items.some((t) => nameKey2(t.name) === key)) filterError("\u540C\u540D\u7B5B\u9009\u5DF2\u5B58\u5728", 409, "DSM_FILTER_EXISTS");
      if (store.items.length >= MAX_FILTERS) filterError(`\u4FDD\u5B58\u7684\u7B5B\u9009\u5DF2\u8FBE\u4E0A\u9650\uFF08${MAX_FILTERS}\uFF09`, 409, "DSM_FILTER_LIMIT");
      const item = { id: newFilterId(store), name: name2, filters: payload, createdAt: Date.now() };
      store.items.push(item);
      return item;
    });
  }
  function remove(ids) {
    const wanted = new Set((Array.isArray(ids) ? ids : []).filter(isSafeFilterId).map(String));
    return mutate((store) => {
      const before = store.items.length;
      store.items = store.items.filter((t) => !wanted.has(t.id));
      return before - store.items.length;
    });
  }
  async function list() {
    const store = await read();
    return store.items;
  }
  return { read, write, mutate, list, save, remove, indexPath, dir };
}

// src/pending-moves.js
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile as writeFile4, rename as rename3, unlink, open } from "node:fs/promises";
import { homedir as homedir4 } from "node:os";
import { join as join4 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
var DEFAULT_DIR = process.env.DSH_SESSIONS_MANAGER_PENDING_DIR || process.env.DSH_SESSIONS_MANAGER_STAR_DIR || join4(homedir4(), ".dsh", "sessions-manager");
var textValue = (v) => typeof v === "string" && v.trim().length > 0;
var object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var conflict = (message = "\u79FB\u52A8\u961F\u5217\u683C\u5F0F\u65E0\u6CD5\u786E\u8BA4\uFF0C\u5DF2\u4FDD\u7559\u539F\u6587\u4EF6") => Object.assign(new Error(message), { status: 409 });
function itemRanges(text) {
  const stack = [], ranges = [];
  let itemsNext = false;
  for (const token of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}\[\]]/g)) {
    const s = token[0], at = token.index, parent = stack.at(-1);
    if (token[1]) {
      if (parent?.keys && token[2]) {
        const key = JSON.parse(token[1]);
        if (parent.keys.has(key)) throw conflict();
        parent.keys.add(key);
        itemsNext = stack.length === 1 && key === "items";
      }
    } else if (s === "[" || s === "{") {
      stack.push({ keys: s === "{" ? /* @__PURE__ */ new Set() : null, items: itemsNext && s === "[", at });
      itemsNext = false;
    } else {
      const frame = stack.pop();
      if (stack.at(-1)?.items) ranges.push([frame.at, at + 1]);
    }
  }
  return ranges;
}
function decode(bytes) {
  let text, doc;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    doc = JSON.parse(text);
  } catch {
    throw conflict();
  }
  if (!object(doc) || ![1, 2].includes(doc.schemaVersion) || !Array.isArray(doc.items)) throw conflict();
  const ranges = itemRanges(text), seen = /* @__PURE__ */ new Set();
  if (ranges.length !== doc.items.length) throw conflict();
  const items = doc.items.map((row, i) => {
    if (!object(row)) throw conflict();
    const { sessionId, targetPath, queuedAt, attempts } = row;
    if (!textValue(sessionId) || seen.has(sessionId) || !textValue(targetPath) || !Number.isFinite(queuedAt) || !Number.isSafeInteger(attempts) || attempts < 0) throw conflict();
    seen.add(sessionId);
    const basic = { sessionId, targetPath, queuedAt, attempts };
    if (doc.schemaVersion === 1) {
      if ("requestId" in row || "phase" in row) throw conflict();
      const requestId2 = "v1-" + createHash("sha256").update(text.slice(...ranges[i])).digest("hex");
      return { ...basic, requestId: requestId2, phase: "pending", cancellable: true };
    }
    const { requestId, phase, nextAttemptAt } = row;
    if (!textValue(requestId) || !Number.isFinite(nextAttemptAt) || !["pending", "executing", "directory-committed"].includes(phase)) throw conflict();
    return { ...basic, requestId, phase, nextAttemptAt, cancellable: phase === "pending" };
  });
  return { text, ranges, items };
}
function createPendingMoveStore(options = {}) {
  const dir = options.dir || DEFAULT_DIR, indexPath = options.indexPath || join4(dir, "pending-moves.json");
  let observedFile = false;
  async function read() {
    let bytes;
    try {
      bytes = await readFile(indexPath);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      if (observedFile) throw conflict("\u5DF2\u8BFB\u53D6\u7684\u79FB\u52A8\u961F\u5217\u6587\u4EF6\u73B0\u5DF2\u4E22\u5931");
      return { items: [] };
    }
    observedFile = true;
    return decode(bytes);
  }
  let lastCancellation = Promise.resolve();
  async function cancel(input, id) {
    const body = typeof input === "string" ? { sessionId: input, requestId: id } : input;
    if (!object(body) || !textValue(body.sessionId) || !textValue(body.requestId) || typeof input !== "string" && id !== void 0 || Object.keys(body).some((key2) => !["sessionId", "requestId", "phase", "targetPath", "queuedAt", "attempts", "nextAttemptAt", "cancellable"].includes(key2))) {
      throw Object.assign(new Error("\u8BF7\u6307\u5B9A\u5355\u4E2A sessionId \u548C requestId"), { status: 400 });
    }
    const key = { sessionId: body.sessionId, requestId: body.requestId };
    const result = lastCancellation.then(() => cancelExact(key));
    lastCancellation = result.catch(() => {
    });
    return result;
  }
  async function cancelExact(body) {
    if (!(await read()).items.some((row) => row.sessionId === body.sessionId)) return 0;
    const lock = indexPath + ".cancel.lock", until = Date.now() + 2e3;
    let handle;
    while (!handle) {
      try {
        handle = await open(lock, "wx", 384);
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
        if (Date.now() >= until) throw conflict("\u79FB\u52A8\u961F\u5217\u6B63\u5728\u88AB\u4FEE\u6539\uFF0C\u672A\u53D6\u6D88\u8BF7\u6C42");
        await delay(10);
      }
    }
    try {
      const { text, items, ranges } = await read();
      const i = items.findIndex((row) => row.sessionId === body.sessionId);
      if (i < 0) return 0;
      if (items[i].requestId !== body.requestId || !items[i].cancellable) throw conflict("\u8BF7\u6C42\u5DF2\u66F4\u6539\u6216\u5DF2\u5F00\u59CB\uFF0C\u4E0D\u80FD\u53D6\u6D88");
      const start = i > 0 ? ranges[i - 1][1] : ranges[i][0];
      const end = i === 0 && ranges.length > 1 ? ranges[1][0] : ranges[i][1];
      const tmp = `${indexPath}.${randomUUID()}.tmp`;
      try {
        await writeFile4(tmp, text.slice(0, start) + text.slice(end), { flag: "wx", mode: 384 });
        await rename3(tmp, indexPath);
      } finally {
        await unlink(tmp).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
      }
      return 1;
    } finally {
      try {
        await handle.close();
      } finally {
        await unlink(lock);
      }
    }
  }
  return { dir, indexPath, list: async () => (await read()).items, cancel };
}

// src/move-notices.js
import { readFileSync as readFileSync4 } from "node:fs";
import { mkdir as mkdir4, rename as rename4, writeFile as writeFile5 } from "node:fs/promises";
import { homedir as homedir5 } from "node:os";
import { join as join5 } from "node:path";
var SCHEMA_VERSION = 1;
var MAX_NOTICES = 20;
var NOTICE_MAX_AGE_MS = 7 * 24 * 3600 * 1e3;
var KINDS = /* @__PURE__ */ new Set(["moved", "abandoned"]);
function isSafeId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200;
}
function str(v, max) {
  return typeof v === "string" && v ? v.slice(0, max) : null;
}
function normalizeNotice(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!KINDS.has(raw.kind) || !isSafeId(raw.sessionId)) return null;
  const at = Number.isFinite(raw.at) && raw.at > 0 ? Math.floor(raw.at) : 0;
  if (!at) return null;
  const sessionId = String(raw.sessionId);
  return {
    id: str(raw.id, 400) || `${sessionId}:${raw.kind}:${at}`,
    kind: raw.kind,
    sessionId,
    targetPath: str(raw.targetPath, 500),
    attempts: Number.isSafeInteger(raw.attempts) && raw.attempts >= 0 ? raw.attempts : null,
    reason: str(raw.reason, 300),
    at
  };
}
function normalizeStore(raw) {
  const source = raw && Array.isArray(raw.items) ? raw.items : [];
  const seen = /* @__PURE__ */ new Set();
  const items = [];
  for (const entry of source) {
    const n = normalizeNotice(entry);
    if (!n || seen.has(n.id)) continue;
    seen.add(n.id);
    items.push(n);
  }
  items.sort((a, b) => a.at - b.at);
  const trimmed = items.length > MAX_NOTICES ? items.slice(items.length - MAX_NOTICES) : items;
  return { schemaVersion: SCHEMA_VERSION, items: trimmed };
}
function createMoveNoticeStore(options = {}) {
  const dir = options.dir || process.env.DSH_SESSIONS_MANAGER_PENDING_DIR || process.env.DSH_SESSIONS_MANAGER_STAR_DIR || join5(homedir5(), ".dsh", "sessions-manager");
  const indexPath = options.indexPath || join5(dir, "move-notices.json");
  let mutation = Promise.resolve();
  function read() {
    try {
      return normalizeStore(JSON.parse(readFileSync4(indexPath, "utf8")));
    } catch (e) {
      return normalizeStore(null);
    }
  }
  async function write(store) {
    await mkdir4(dir, { recursive: true });
    const tmp = join5(dir, `.move-notices-${process.pid}-${Date.now()}.tmp`);
    await writeFile5(tmp, JSON.stringify(normalizeStore(store), null, 2), { encoding: "utf8", mode: 384 });
    await rename4(tmp, indexPath);
  }
  function mutate(mutator) {
    const operation = mutation.then(async () => {
      const store = read();
      const result = await mutator(store);
      await write(store);
      return result;
    });
    mutation = operation.catch(() => {
    });
    return operation;
  }
  return {
    indexPath,
    // 终局落一条通知；同 id（会话+类型+时刻）幂等去重。
    append: (notice) => mutate((store) => {
      const n = normalizeNotice(notice);
      if (!n) return null;
      if (store.items.some((x) => x.id === n.id)) return n;
      store.items.push(n);
      return n;
    }),
    // 只读列出未过期、未 ack 的通知（按时间升序）。过期项在下次写入时随归一化清掉。
    async list() {
      const now = Date.now();
      return read().items.filter((n) => now - n.at <= NOTICE_MAX_AGE_MS);
    },
    ack: (ids) => mutate((store) => {
      const drop = new Set((Array.isArray(ids) ? ids : []).filter((v) => typeof v === "string" && v.length <= 400).map(String));
      const before = store.items.length;
      store.items = store.items.filter((n) => !drop.has(n.id));
      return before - store.items.length;
    })
  };
}

// src/state-temp-sweep.js
import { readdir, rm, stat } from "node:fs/promises";
import { join as join6 } from "node:path";
var TEMP_NAME_RE = /^\..+-\d+-\d+\.tmp$/;
async function sweepStaleStateTemps(dirs, options = {}) {
  const maxAgeMs = Number.isSafeInteger(options.maxAgeMs) && options.maxAgeMs >= 0 ? options.maxAgeMs : 36e5;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  let removed = 0;
  for (const dir of Array.isArray(dirs) ? dirs : []) {
    if (typeof dir !== "string" || dir.length === 0) continue;
    let entries;
    try {
      entries = await readdir(dir);
    } catch (e) {
      continue;
    }
    for (const name2 of entries) {
      if (!TEMP_NAME_RE.test(name2)) continue;
      const path = join6(dir, name2);
      let info;
      try {
        info = await stat(path);
      } catch (e) {
        continue;
      }
      if (!info.isFile()) continue;
      if (now - info.mtimeMs < maxAgeMs) continue;
      try {
        await rm(path, { force: true });
        removed++;
      } catch (e) {
      }
    }
  }
  return removed;
}

// src/storage-stats.js
var UNGROUPED_KEY = "__ungrouped__";
function isFiniteSize(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function aggregateStorage(items, options = {}) {
  const topN = Number.isInteger(options.topN) && options.topN > 0 ? options.topN : 10;
  const list = Array.isArray(items) ? items : [];
  const buckets = /* @__PURE__ */ new Map();
  const sized = [];
  let totalBytes = 0;
  let unknownSessions = 0;
  let counted = 0;
  for (const item of list) {
    if (!item || item.sessionId == null) continue;
    counted++;
    const id = String(item.sessionId);
    const path = item.workspacePath ? String(item.workspacePath) : null;
    const key = path || UNGROUPED_KEY;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { key, path, title: item.workspaceTitle ? String(item.workspaceTitle) : null, bytes: 0, sessions: 0 };
      buckets.set(key, bucket);
    }
    bucket.sessions++;
    if (isFiniteSize(item.sizeBytes)) {
      bucket.bytes += item.sizeBytes;
      totalBytes += item.sizeBytes;
      sized.push({
        sessionId: id,
        title: item.title || null,
        workspacePath: path,
        workspaceTitle: bucket.title,
        sizeBytes: item.sizeBytes
      });
    } else {
      unknownSessions++;
    }
  }
  const workspaces = [...buckets.values()].sort((a, b) => b.bytes - a.bytes || b.sessions - a.sessions || a.key.localeCompare(b.key)).map((bucket) => ({ ...bucket, share: totalBytes > 0 ? bucket.bytes / totalBytes : 0 }));
  const top = sized.sort((a, b) => b.sizeBytes - a.sizeBytes || a.sessionId.localeCompare(b.sessionId)).slice(0, topN);
  return {
    totalBytes,
    sessionCount: counted,
    sizedSessions: sized.length,
    unknownSessions,
    workspaces,
    top
  };
}

// src/auto-archive.js
import { mkdir as mkdir5, rename as rename5, writeFile as writeFile6 } from "node:fs/promises";
import { readFileSync as readFileSync5 } from "node:fs";
import { homedir as homedir6 } from "node:os";
import { join as join7 } from "node:path";
var AUTO_ARCHIVE_SCHEMA_VERSION = 4;
var INACTIVE_DAY_OPTIONS = Object.freeze([0, 30, 60, 90]);
var DAY_MS = 864e5;
var RUN_INTERVAL_MS = DAY_MS;
var DEFAULT_DIR2 = join7(homedir6(), ".dsh", "sessions-manager");
function normalizeAutoArchiveStore(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const settings = source.settings && typeof source.settings === "object" ? source.settings : {};
  const inactiveDays = INACTIVE_DAY_OPTIONS.includes(settings.inactiveDays) ? settings.inactiveDays : 0;
  return {
    schemaVersion: AUTO_ARCHIVE_SCHEMA_VERSION,
    settings: {
      inactiveDays,
      // Starred sessions are an explicit "keep" mark, so they are skipped
      // unless the user opts out.
      skipStarred: settings.skipStarred !== false
    },
    lastRunAt: Number.isFinite(source.lastRunAt) ? source.lastRunAt : null,
    lastArchivedCount: Number.isInteger(source.lastArchivedCount) && source.lastArchivedCount >= 0 ? source.lastArchivedCount : 0
  };
}
function pickInactiveCandidates(items, options = {}) {
  const days = options.inactiveDays;
  if (!INACTIVE_DAY_OPTIONS.includes(days) || days === 0) return [];
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const cutoff = now - days * DAY_MS;
  const skipStarred = options.skipStarred !== false;
  const activeIds = new Set(
    Array.isArray(options.activeSessionIds) ? options.activeSessionIds.map((id) => String(id)) : options.activeSessionId != null ? [String(options.activeSessionId)] : []
  );
  const list = Array.isArray(items) ? items : [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of list) {
    if (!item || item.sessionId == null) continue;
    const id = String(item.sessionId);
    if (seen.has(id)) continue;
    if (item.archived) continue;
    if (skipStarred && item.starred) continue;
    if (activeIds.has(id)) continue;
    const updatedAt = Number(item.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt <= 0) continue;
    if (updatedAt < cutoff) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}
function createAutoArchiveStore(options = {}) {
  const dir = options.dir || process.env.DSH_SESSIONS_MANAGER_AUTO_ARCHIVE_DIR || DEFAULT_DIR2;
  const indexPath = options.indexPath || join7(dir, "auto-archive.json");
  let mutation = Promise.resolve();
  async function read() {
    try {
      return normalizeAutoArchiveStore(JSON.parse(readFileSync5(indexPath, "utf8")));
    } catch {
      return normalizeAutoArchiveStore(null);
    }
  }
  async function write(store) {
    await mkdir5(dir, { recursive: true });
    const tmp = join7(dir, `.auto-archive-${process.pid}-${Date.now()}.tmp`);
    await writeFile6(tmp, JSON.stringify(normalizeAutoArchiveStore(store), null, 2), { encoding: "utf8", mode: 384 });
    await rename5(tmp, indexPath);
  }
  function mutate(mutator) {
    const operation = mutation.then(async () => {
      const store = await read();
      const result = await mutator(store);
      await write(store);
      return result;
    });
    mutation = operation.catch(() => {
    });
    return operation;
  }
  function update(patch = {}) {
    return mutate((store) => {
      if (Object.prototype.hasOwnProperty.call(patch, "inactiveDays")) {
        const days = Number(patch.inactiveDays);
        if (!INACTIVE_DAY_OPTIONS.includes(days)) {
          const error = new Error(`inactiveDays \u4EC5\u652F\u6301 ${INACTIVE_DAY_OPTIONS.join("\u3001")}`);
          error.status = 400;
          throw error;
        }
        store.settings.inactiveDays = days;
      }
      if (Object.prototype.hasOwnProperty.call(patch, "skipStarred")) {
        store.settings.skipStarred = !!patch.skipStarred;
      }
      return store.settings;
    });
  }
  function recordRun(count, at = Date.now()) {
    return mutate((store) => {
      store.lastRunAt = at;
      store.lastArchivedCount = Number.isInteger(count) && count >= 0 ? count : 0;
      return store;
    });
  }
  function isFresh2(store, now = Date.now()) {
    return Number.isFinite(store && store.lastRunAt) && now - store.lastRunAt < RUN_INTERVAL_MS;
  }
  return { read, write, mutate, update, recordRun, isFresh: isFresh2, indexPath, dir };
}

// src/session-meta-cache.js
var DEFAULT_TTL_MS = 5 * 60 * 1e3;
var DEFAULT_MAX = 4e3;
var REVISION_PREFIX = "rev:";
function fingerprintOf(stat6) {
  if (!stat6 || typeof stat6 !== "object") return null;
  if (typeof stat6.revision === "string" && stat6.revision.length > 0) {
    return REVISION_PREFIX + stat6.revision;
  }
  const mtimeMs = stat6.mtimeMs;
  const size = stat6.size;
  if (typeof mtimeMs !== "number" || !Number.isFinite(mtimeMs) || mtimeMs <= 0) return null;
  if (typeof size !== "number" || !Number.isFinite(size) || size < 0) return null;
  return `${Math.floor(mtimeMs)}:${size}`;
}
function isPersistableFingerprint(fingerprint) {
  return typeof fingerprint === "string" && fingerprint !== "" && !fingerprint.startsWith(REVISION_PREFIX);
}
function persistFingerprintOf(stat6) {
  const fp = fingerprintOf(stat6);
  if (fp && isPersistableFingerprint(fp)) return fp;
  if (stat6 && Number.isFinite(stat6.sizeBytes) && stat6.sizeBytes >= 0) return `sz:${stat6.sizeBytes}`;
  return null;
}
function isFresh(entry, stat6, now, ttlMs = DEFAULT_TTL_MS) {
  if (!entry) return false;
  const fp = fingerprintOf(stat6);
  if (!fp) return false;
  if (entry.fingerprint !== fp) return false;
  if (typeof entry.at !== "number") return false;
  if (fp.startsWith(REVISION_PREFIX)) return true;
  return now - entry.at <= ttlMs;
}
function partitionByCache(ids, statsById, cache, now = Date.now(), ttlMs = DEFAULT_TTL_MS) {
  const cached = /* @__PURE__ */ new Map();
  const missing = [];
  for (const id of ids) {
    const entry = cache && cache.get(String(id));
    const stat6 = statsById && statsById.get(String(id));
    if (isFresh(entry, stat6, now, ttlMs) && entry && entry.meta) {
      cached.set(String(id), entry.meta);
    } else {
      missing.push(String(id));
    }
  }
  return { cached, missing };
}
function createSessionMetaCache(opts = {}) {
  const ttlMs = Number.isFinite(opts.ttlMs) ? opts.ttlMs : DEFAULT_TTL_MS;
  const max = Number.isInteger(opts.max) && opts.max > 0 ? opts.max : DEFAULT_MAX;
  const map = /* @__PURE__ */ new Map();
  let hits = 0;
  let misses = 0;
  return {
    // 命中返回 meta，未命中/无法校验返回 null。
    get(id, stat6) {
      const key = String(id);
      const entry = map.get(key);
      if (isFresh(entry, stat6, Date.now(), ttlMs)) {
        hits++;
        map.delete(key);
        map.set(key, entry);
        return entry.meta;
      }
      misses++;
      return null;
    },
    set(id, stat6, meta) {
      if (!meta) return null;
      const fp = fingerprintOf(stat6);
      if (!fp) return null;
      const key = String(id);
      map.delete(key);
      map.set(key, { fingerprint: fp, at: Date.now(), meta });
      if (map.size > max) {
        const oldest = map.keys().next().value;
        if (oldest !== void 0) map.delete(oldest);
      }
      return meta;
    },
    // 批量判定：一次算出「命中缓存」与「需要解码」两组，供列表构建做批量投影。
    partition(ids, statsById) {
      return partitionByCache(ids, statsById, map, Date.now(), ttlMs);
    },
    invalidate(id) {
      if (id == null) return false;
      const key = String(id);
      const had = map.has(key);
      map.delete(key);
      return had;
    },
    retain(ids) {
      for (const id of map.keys()) if (!ids.has(id)) map.delete(id);
    },
    clear() {
      map.clear();
    },
    get size() {
      return map.size;
    },
    stats() {
      return { size: map.size, hits, misses, ttlMs };
    }
  };
}

// src/title-persist-index.js
import { mkdir as mkdir6, readFile as readFile2, rename as rename6, writeFile as writeFile7 } from "node:fs/promises";
import { dirname, join as join8 } from "node:path";
var TITLE_INDEX_SCHEMA_VERSION = 2;
var MAX_ENTRIES = 2e4;
function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const title = typeof raw.title === "string" ? raw.title : null;
  const cwd = typeof raw.cwd === "string" ? raw.cwd : null;
  const createdAt = typeof raw.createdAt === "number" ? raw.createdAt : null;
  const fingerprint = typeof raw.fingerprint === "string" && raw.fingerprint ? raw.fingerprint : null;
  const updatedAt = typeof raw.updatedAt === "number" ? raw.updatedAt : 0;
  const resolved = raw.resolved === true || raw.resolved === 1;
  if (!fingerprint || fingerprint.startsWith("rev:")) return null;
  if (!title && !cwd) return null;
  if (!title && !resolved) return null;
  const entry = { title, cwd, createdAt, fingerprint, updatedAt };
  if (resolved) entry.resolved = 1;
  return entry;
}
function normalizeTitleIndex(raw) {
  const entries = {};
  if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") {
    for (const [id, entry] of Object.entries(raw.entries)) {
      if (typeof id !== "string" || !id || id.length > 200) continue;
      const normalized = normalizeEntry(entry);
      if (normalized) entries[id] = normalized;
    }
  }
  return { schemaVersion: TITLE_INDEX_SCHEMA_VERSION, entries };
}
function mergeEntries(left, right) {
  const merged = { ...left };
  for (const [id, entry] of Object.entries(right)) merged[id] = entry;
  const ids = Object.keys(merged);
  if (ids.length > MAX_ENTRIES) {
    ids.sort((a, b) => (merged[a].updatedAt || 0) - (merged[b].updatedAt || 0));
    for (const id of ids.slice(0, ids.length - MAX_ENTRIES)) delete merged[id];
  }
  return merged;
}
function createTitleIndexStore({ dir, file }) {
  let cache = null;
  let chain = Promise.resolve();
  const path = file || join8(dir, "title-index.json");
  async function readRaw() {
    try {
      return normalizeTitleIndex(JSON.parse(await readFile2(path, "utf8")));
    } catch (e) {
      return normalizeTitleIndex(null);
    }
  }
  function enqueue(mutator) {
    const operation = chain.then(async () => {
      const store = cache || (cache = (await readRaw()).entries);
      await mutator(store);
      return store;
    });
    chain = operation.catch(() => {
    });
    return operation;
  }
  return {
    // 只读：内存优先，未加载过才落盘一次。绝不抛错。
    async entries() {
      if (cache) return cache;
      cache = (await readRaw()).entries;
      return cache;
    },
    // 批量合并写入（原子替换）。失败静默：索引只是加速器，坏了下次重解码。
    async merge(batch) {
      const right = {};
      for (const [id, entry] of Object.entries(batch || {})) {
        const normalized = normalizeEntry(entry);
        if (normalized) right[String(id)] = normalized;
      }
      if (!Object.keys(right).length) return false;
      await enqueue(async (store) => {
        const next = mergeEntries(store, right);
        await mkdir6(dirname(path), { recursive: true });
        const tmp = join8(dirname(path), `.title-index-${process.pid}-${Date.now()}.tmp`);
        await writeFile7(tmp, JSON.stringify({ schemaVersion: TITLE_INDEX_SCHEMA_VERSION, entries: next }), { encoding: "utf8", mode: 384 });
        await rename6(tmp, path);
        cache = next;
      });
      return true;
    },
    async remove(ids) {
      const wanted = new Set((ids || []).map(String));
      if (!wanted.size) return false;
      await enqueue(async (store) => {
        let changed = false;
        for (const id of wanted) {
          if (id in store) {
            delete store[id];
            changed = true;
          }
        }
        if (!changed) return;
        await mkdir6(dirname(path), { recursive: true });
        const tmp = join8(dirname(path), `.title-index-${process.pid}-${Date.now()}.tmp`);
        await writeFile7(tmp, JSON.stringify({ schemaVersion: TITLE_INDEX_SCHEMA_VERSION, entries: store }), { encoding: "utf8", mode: 384 });
        await rename6(tmp, path);
      });
      return true;
    }
  };
}

// src/empty-scan-index.js
import { mkdir as mkdir7, readFile as readFile3, rename as rename7, writeFile as writeFile8 } from "node:fs/promises";
import { dirname as dirname2, join as join9 } from "node:path";
var EMPTY_SCAN_SCHEMA_VERSION = 1;
var MAX_ENTRIES2 = 2e4;
function normalizeEntry2(raw) {
  if (!raw || typeof raw !== "object") return null;
  const empty = raw.empty === 1 || raw.empty === true ? 1 : raw.empty === 0 || raw.empty === false ? 0 : null;
  const fingerprint = typeof raw.fingerprint === "string" && raw.fingerprint ? raw.fingerprint : null;
  const updatedAt = typeof raw.updatedAt === "number" ? raw.updatedAt : 0;
  if (empty === null || !fingerprint || fingerprint.startsWith("rev:")) return null;
  return { empty, fingerprint, updatedAt };
}
function normalizeEmptyScanIndex(raw) {
  const entries = {};
  if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") {
    for (const [id, entry] of Object.entries(raw.entries)) {
      if (typeof id !== "string" || !id || id.length > 200) continue;
      const normalized = normalizeEntry2(entry);
      if (normalized) entries[id] = normalized;
    }
  }
  return { schemaVersion: EMPTY_SCAN_SCHEMA_VERSION, entries };
}
function mergeEntries2(left, right) {
  const merged = { ...left };
  for (const [id, entry] of Object.entries(right)) merged[id] = entry;
  const ids = Object.keys(merged);
  if (ids.length > MAX_ENTRIES2) {
    ids.sort((a, b) => (merged[a].updatedAt || 0) - (merged[b].updatedAt || 0));
    for (const id of ids.slice(0, ids.length - MAX_ENTRIES2)) delete merged[id];
  }
  return merged;
}
function createEmptyScanStore({ dir, file }) {
  let cache = null;
  let chain = Promise.resolve();
  const path = file || join9(dir, "empty-scan.json");
  async function readRaw() {
    try {
      return normalizeEmptyScanIndex(JSON.parse(await readFile3(path, "utf8")));
    } catch (e) {
      return normalizeEmptyScanIndex(null);
    }
  }
  function enqueue(mutator) {
    const operation = chain.then(async () => {
      const store = cache || (cache = (await readRaw()).entries);
      await mutator(store);
      return store;
    });
    chain = operation.catch(() => {
    });
    return operation;
  }
  return {
    async entries() {
      if (cache) return cache;
      cache = (await readRaw()).entries;
      return cache;
    },
    async merge(batch) {
      const right = {};
      for (const [id, entry] of Object.entries(batch || {})) {
        const normalized = normalizeEntry2(entry);
        if (normalized) right[String(id)] = normalized;
      }
      if (!Object.keys(right).length) return false;
      await enqueue(async (store) => {
        const next = mergeEntries2(store, right);
        await mkdir7(dirname2(path), { recursive: true });
        const tmp = join9(dirname2(path), `.empty-scan-${process.pid}-${Date.now()}.tmp`);
        await writeFile8(tmp, JSON.stringify({ schemaVersion: EMPTY_SCAN_SCHEMA_VERSION, entries: next }), { encoding: "utf8", mode: 384 });
        await rename7(tmp, path);
        cache = next;
      });
      return true;
    },
    async remove(ids) {
      const wanted = new Set((ids || []).map(String));
      if (!wanted.size) return false;
      await enqueue(async (store) => {
        let changed = false;
        for (const id of wanted) {
          if (id in store) {
            delete store[id];
            changed = true;
          }
        }
        if (!changed) return;
        await mkdir7(dirname2(path), { recursive: true });
        const tmp = join9(dirname2(path), `.empty-scan-${process.pid}-${Date.now()}.tmp`);
        await writeFile8(tmp, JSON.stringify({ schemaVersion: EMPTY_SCAN_SCHEMA_VERSION, entries: store }), { encoding: "utf8", mode: 384 });
        await rename7(tmp, path);
      });
      return true;
    }
  };
}

// src/active-session.js
var DEFAULT_ACTIVE_TTL_MS = 45 * 1e3;
var MAX_ACTIVE_REPORTS = 32;
function isUsableSessionId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\\/\0]/.test(value) && value !== "." && value !== "..";
}
function createActiveSessionTracker(options = {}) {
  const ttl = Number.isFinite(options.ttlMs) ? Number(options.ttlMs) : DEFAULT_ACTIVE_TTL_MS;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const reports = /* @__PURE__ */ new Map();
  function trim(at) {
    for (const [key, value] of reports) if (at - value.at > ttl) reports.delete(key);
    while (reports.size > MAX_ACTIVE_REPORTS) {
      const oldest = reports.keys().next().value;
      if (oldest === void 0) break;
      reports.delete(oldest);
    }
  }
  function report(clientId, sessionId, at = now()) {
    const key = typeof clientId === "string" && clientId ? clientId.slice(0, 64) : "default";
    if (sessionId === null || sessionId === void 0 || sessionId === "") {
      reports.delete(key);
      return true;
    }
    if (!isUsableSessionId(sessionId)) return false;
    reports.set(key, { id: String(sessionId), at });
    trim(at);
    return true;
  }
  function activeIds(at = now()) {
    const out = /* @__PURE__ */ new Set();
    for (const [key, value] of reports) {
      if (at - value.at > ttl) {
        reports.delete(key);
        continue;
      }
      out.add(value.id);
    }
    return out;
  }
  return {
    report,
    activeIds,
    get size() {
      return reports.size;
    },
    clear() {
      reports.clear();
    }
  };
}

// src/compat/persistence.js
import { stat as stat3 } from "node:fs/promises";

// src/handle-era-paths.js
import { readdir as readdir2, stat as stat2 } from "node:fs/promises";
import { basename, join as join10 } from "node:path";

// src/path-guard.js
function splitSegments(target) {
  return String(target).replace(/[\\/]+$/, "").split(/[\\/]/).filter((seg) => seg.length > 0);
}
function stripDriveLetter(segments) {
  return segments.length > 0 && /^[A-Za-z]:$/.test(segments[0]) ? segments.slice(1) : segments;
}
function pathOwnsSession(target, sid) {
  if (typeof target !== "string" || target.length === 0) return false;
  if (typeof sid !== "string" || sid.length === 0) return false;
  const segments = stripDriveLetter(splitSegments(target));
  if (segments.length === 0) return false;
  const file = segments[segments.length - 1];
  if (segments.length >= 2 && segments[segments.length - 2] === sid) return true;
  if (file.includes(sid)) {
    const ID_CHAR = /[A-Za-z0-9_-]/;
    let from = 0;
    while (true) {
      const at = file.indexOf(sid, from);
      if (at < 0) return false;
      const before = at > 0 ? file[at - 1] : "";
      const after = at + sid.length < file.length ? file[at + sid.length] : "";
      if (!(before && ID_CHAR.test(before)) && !(after && ID_CHAR.test(after))) return true;
      from = at + 1;
    }
  }
  return false;
}

// src/handle-era-paths.js
var GENERATION_LOG_RE = /^session(\.v\d+)?\.jsonl(\.zst(d)?)?$/;
function isSafeChar(ch) {
  return ch !== "~" && /^[A-Za-z0-9._-]$/.test(ch);
}
function projectKeyFor(cwd) {
  const s = String(cwd);
  if (s.length === 0) throw new Error("cannot encode an empty project path");
  let readable = "";
  let separatorRun = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "/" || ch === "\\" || ch === ":") {
      if (!separatorRun) readable += "-";
      separatorRun = true;
    } else if (isSafeChar(ch)) {
      readable += ch;
      separatorRun = false;
    } else {
      readable += "~" + s.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
      separatorRun = false;
    }
  }
  return "--" + (readable.replace(/^-+/, "") || "root").slice(0, 251) + "--";
}
function encodeSegmentFor(raw) {
  const s = String(raw);
  if (s.length === 0) throw new Error("cannot encode an empty path segment");
  if (s === ".") return "~002E";
  if (s === "..") return "~002E~002E";
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    out += isSafeChar(ch) ? ch : "~" + s.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return out;
}
function resolveSessionRoot(sp) {
  const root = sp && typeof sp === "object" ? sp.root : void 0;
  return typeof root === "string" && root.length > 0 ? root : null;
}
function deriveSessionDir(root, cwd, id) {
  const project = cwd === void 0 || cwd === null || cwd === "" ? join10(root, "_no-cwd") : join10(root, projectKeyFor(cwd));
  return join10(project, encodeSegmentFor(id));
}
function generationVersionOf(name2) {
  return Number((String(name2).match(/^session\.v(\d+)\./) || [])[1] || 0);
}
async function locateSessionArtifacts(sp, header) {
  const root = resolveSessionRoot(sp);
  if (!root || !header || header.id == null) return null;
  const sid = String(header.id);
  let sessionDir;
  try {
    sessionDir = deriveSessionDir(root, header.cwd, sid);
  } catch (e) {
    return null;
  }
  if (basename(sessionDir) !== encodeSegmentFor(sid)) return null;
  let entries;
  try {
    const st = await stat2(sessionDir);
    if (!st.isDirectory()) return null;
    entries = await readdir2(sessionDir);
  } catch (e) {
    return null;
  }
  const generationFiles = entries.filter((name2) => GENERATION_LOG_RE.test(name2));
  if (generationFiles.length === 0) return null;
  generationFiles.sort((a, b) => generationVersionOf(b) - generationVersionOf(a));
  const logPath = join10(sessionDir, generationFiles[0]);
  if (!pathOwnsSession(logPath, sid)) return null;
  return {
    root,
    projectDir: join10(root, header.cwd === void 0 || header.cwd === null || header.cwd === "" ? "_no-cwd" : projectKeyFor(header.cwd)),
    sessionDir,
    logPath,
    generationFiles,
    // 最高代版本号：0 = legacy `session.jsonl[.zstd]`，≥1 = `session.vN.jsonl[.zstd]`。
    // 上层用它判断「另一个目录里的同 id 副本是不是被取代的旧代」。
    generationVersion: generationVersionOf(generationFiles[0])
  };
}

// src/compat/persistence.js
var DEFAULT_CHUNK = 400;
async function existsOnDisk(path) {
  if (typeof path !== "string" || !path) return false;
  try {
    const st = await stat3(path);
    return st.isFile();
  } catch (e) {
    return false;
  }
}
var MAX_CHUNKS = 2e4;
function normalizeReadResult(events) {
  if (events === void 0 || events === null) return [];
  if (Array.isArray(events)) return events;
  if (typeof events === "object" && Array.isArray(events.events)) return events.events;
  if (typeof events[Symbol.iterator] === "function") return [...events];
  const error = new Error(
    "DSH \u4F1A\u8BDD\u8BFB\u53D6\u8FD4\u56DE\u4E86\u65E0\u6CD5\u8BC6\u522B\u7684\u7ED3\u6784\uFF08runtime \u63A5\u53E3\u53EF\u80FD\u5DF2\u53D8\u66F4\uFF09\uFF0C\u5DF2\u505C\u6B62\u89E3\u6790\u4EE5\u514D\u8BEF\u5224\u4E3A\u7A7A\uFF1A" + Object.prototype.toString.call(events)
  );
  error.code = "DSM_READ_SHAPE_UNKNOWN";
  throw error;
}
async function closeQuietly(handle) {
  try {
    if (handle && typeof handle.close === "function") await handle.close();
  } catch (e) {
  }
}
function asHeader(value) {
  if (!value || typeof value !== "object") return null;
  const candidate = value.header && typeof value.header === "object" ? value.header : value;
  return candidate.id == null ? null : candidate;
}
function normalizePersistenceEntry(value) {
  const header = asHeader(value);
  if (!header) return null;
  const snapshot = value && value.header === header ? value : null;
  return {
    header,
    snapshot,
    id: String(header.id),
    sizeBytes: snapshot && Number.isFinite(snapshot.sizeBytes) ? Number(snapshot.sizeBytes) : null,
    eventCount: snapshot && Number.isSafeInteger(snapshot.eventCount) ? snapshot.eventCount : null,
    revision: snapshot && typeof snapshot.revision === "string" && snapshot.revision ? snapshot.revision : null
  };
}
function normalizePersistenceList(values) {
  if (!Array.isArray(values)) return [];
  return values.map(normalizePersistenceEntry).filter(Boolean);
}
function createPersistenceAdapter(service) {
  if (!service || typeof service.list !== "function") throw new TypeError("sessionPersistence.list is required");
  const hasStat = typeof service.stat === "function";
  const kind = typeof service.open === "function" ? "session-handle" : "legacy";
  async function listEntries(options) {
    const values = await service.list(options);
    if (!Array.isArray(values)) throw new Error("Invalid session directory response");
    const entries = normalizePersistenceList(values);
    if (entries.length !== values.length) throw new Error("Invalid session directory entry");
    return entries;
  }
  async function statSession(id) {
    if (!hasStat) return null;
    const snapshot = await service.stat(id);
    return snapshot ? normalizePersistenceEntry(snapshot) : null;
  }
  async function readChunk(handle, offset, length, signal) {
    if (signal && signal.aborted) {
      const error = new Error("\u4F1A\u8BDD\u8BFB\u53D6\u5DF2\u53D6\u6D88");
      error.code = "DSM_READ_ABORTED";
      throw error;
    }
    const events = await handle.read(offset, length, signal ? { signal } : void 0);
    return normalizeReadResult(events);
  }
  async function readChunks(id, { offset = 0, chunkSize = DEFAULT_CHUNK, signal, onEvents }) {
    if (typeof service.open !== "function") throw new Error("\u5F53\u524D DSH \u6301\u4E45\u5316\u670D\u52A1\u4E0D\u652F\u6301\u8BFB\u53D6\u4F1A\u8BDD");
    const handle = await service.open(id, "read");
    if (!handle || typeof handle.read !== "function" || typeof handle.close !== "function") {
      await closeQuietly(handle);
      throw new Error("DSH \u8FD4\u56DE\u4E86\u65E0\u6548\u7684 SessionHandle");
    }
    let cursor = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
    let total = 0;
    try {
      for (let round = 0; round < MAX_CHUNKS; round++) {
        const events = await readChunk(handle, cursor, chunkSize, signal);
        if (events.length === 0) break;
        cursor += events.length;
        total += events.length;
        if (onEvents) await onEvents(events, { offset: cursor - events.length, total });
        if (events.length < chunkSize) break;
      }
    } finally {
      await closeQuietly(handle);
    }
    return {
      meta: handle.header || handle.meta || null,
      inheritedEventCount: Number.isSafeInteger(handle.inheritedEventCount) ? handle.inheritedEventCount : 0,
      eventCount: total
    };
  }
  async function inspectSession(id, opts = {}) {
    const chunkSize = Number.isSafeInteger(opts.chunkSize) && opts.chunkSize > 0 ? opts.chunkSize : DEFAULT_CHUNK;
    if (typeof service.open === "function") {
      if (opts.signal && opts.signal.aborted) {
        const error = new Error("\u4F1A\u8BDD\u8BFB\u53D6\u5DF2\u53D6\u6D88");
        error.code = "DSM_READ_ABORTED";
        throw error;
      }
      return readChunks(id, { offset: opts.offset || 0, chunkSize, signal: opts.signal, onEvents: opts.onEvents });
    }
    if (typeof service.readFrom !== "function") throw new Error("\u5F53\u524D DSH \u6301\u4E45\u5316\u670D\u52A1\u4E0D\u652F\u6301\u8BFB\u53D6\u4F1A\u8BDD");
    if (opts.signal && opts.signal.aborted) {
      const error = new Error("\u4F1A\u8BDD\u8BFB\u53D6\u5DF2\u53D6\u6D88");
      error.code = "DSM_READ_ABORTED";
      throw error;
    }
    const result = await service.readFrom(id, opts.offset || 0);
    const events = normalizeReadResult(result && result.events);
    if (opts.onEvents && events.length) await opts.onEvents(events, { offset: opts.offset || 0, total: events.length });
    return {
      meta: result && result.meta ? result.meta : null,
      inheritedEventCount: result && Number.isSafeInteger(result.inheritedEventCount) ? result.inheritedEventCount : 0,
      eventCount: events.length
    };
  }
  async function readSession(id, offset = 0) {
    if (typeof service.readFrom === "function") {
      const result = await service.readFrom(id, offset);
      return {
        meta: result && result.meta ? result.meta : null,
        inheritedEventCount: result && Number.isSafeInteger(result.inheritedEventCount) ? result.inheritedEventCount : 0,
        events: result && Array.isArray(result.events) ? result.events : []
      };
    }
    const events = [];
    const summary = await readChunks(id, { offset, onEvents: (batch) => {
      events.push(...batch);
    } });
    return {
      meta: summary.meta,
      inheritedEventCount: summary.inheritedEventCount,
      events
    };
  }
  function locate(header) {
    if (typeof service.locate === "function") return service.locate(header);
    return null;
  }
  async function locateVerified(header) {
    if (typeof service.locate === "function") {
      try {
        const loc = service.locate(header);
        if (loc && typeof loc.path === "string" && await existsOnDisk(loc.path)) {
          return { path: loc.path, sessionDir: null };
        }
      } catch (e) {
      }
    }
    const artifacts = await locateSessionArtifacts(service, header);
    return artifacts ? { path: artifacts.logPath, sessionDir: artifacts.sessionDir } : null;
  }
  return { kind, listEntries, readSession, inspectSession, statSession, locate, locateVerified, hasStat };
}

// src/compat/capabilities.js
function action(available, reason = null) {
  return { available: !!available, reason: available ? null : reason };
}
function detectCapabilities({ persistence, workspaceRegistry }) {
  const handleApi = !!(persistence && typeof persistence.open === "function");
  const legacyRead = !!(persistence && typeof persistence.readFrom === "function");
  const legacyLocate = !!(persistence && (typeof persistence.locate === "function" || persistence.backend && typeof persistence.backend.locate === "function"));
  const handleEraRoot = !!(handleApi && persistence && typeof persistence.root === "string" && persistence.root.length > 0);
  const canVerifyExistence = !!(handleApi || legacyRead || persistence && typeof persistence.stat === "function");
  const readOk = legacyRead || handleApi;
  const matrix = {
    readInspection: action(readOk, "\u5F53\u524D DSH \u672A\u63D0\u4F9B\u53EF\u8BC6\u522B\u7684\u4F1A\u8BDD\u8BFB\u53D6\u63A5\u53E3"),
    archive: action(!!(workspaceRegistry && typeof workspaceRegistry.archiveSession === "function"), "\u5F53\u524D DSH \u672A\u63D0\u4F9B\u5F52\u6863\u63A5\u53E3"),
    softTrash: action(readOk, "\u5F53\u524D DSH \u65E0\u6CD5\u8BFB\u53D6\u4F1A\u8BDD\uFF0C\u4E0D\u80FD\u5B89\u5168\u79FB\u5165\u56DE\u6536\u7AD9"),
    // 恢复不再无条件宣称可用：必须能校验底层会话仍存在（stat 或 list），
    // 否则恢复只会制造一条指向已消失日志的僵尸条目。
    restoreIndexedSession: action(canVerifyExistence, "\u5F53\u524D DSH \u65E0\u6CD5\u6821\u9A8C\u5E95\u5C42\u4F1A\u8BDD\u662F\u5426\u5B58\u5728\uFF0C\u4E0D\u80FD\u5B89\u5168\u6062\u590D"),
    physicalPurge: action(
      !handleApi && legacyLocate || handleApi && handleEraRoot && canVerifyExistence,
      handleApi && !handleEraRoot ? "\u65E0\u6CD5\u4ECE\u5F53\u524D DSH \u540E\u7AEF\u786E\u8BA4\u4F1A\u8BDD\u5B58\u50A8\u6839\u76EE\u5F55\uFF0C\u5DF2\u505C\u6B62\u7269\u7406\u5220\u9664\u4EE5\u4FDD\u62A4\u6570\u636E\u5B89\u5168" : "\u5F53\u524D DSH \u7248\u672C\u5C1A\u672A\u63D0\u4F9B\u7ECF\u8FC7\u9A8C\u8BC1\u7684\u5B89\u5168\u6C38\u4E45\u5220\u9664\u80FD\u529B\uFF1B\u79FB\u5165\u56DE\u6536\u7AD9\u4E0D\u4F1A\u91CA\u653E\u78C1\u76D8\u7A7A\u95F4"
    ),
    // The public workspace and persistence contracts expose no atomic relocation.
    // A filesystem path proves neither ownership of the log nor a durable cwd change.
    relocateSession: action(false, "\u5F53\u524D DSH \u672A\u63D0\u4F9B\u53EF\u5B89\u5168\u8DE8\u5DE5\u4F5C\u533A\u7684\u539F\u751F\u4F1A\u8BDD\u79FB\u52A8\u63A5\u53E3\uFF0C\u4E0D\u4F1A\u79FB\u52A8\u6216\u6392\u961F")
  };
  matrix.read = matrix.readInspection;
  matrix.trash = matrix.softTrash;
  matrix.restoreTrash = matrix.restoreIndexedSession;
  matrix.purge = matrix.physicalPurge;
  matrix.move = matrix.relocateSession;
  return {
    persistence: handleApi ? "session-handle" : "legacy",
    actions: matrix
  };
}
function requireCapability(capabilities, name2) {
  const value = capabilities && capabilities.actions && capabilities.actions[name2];
  if (value && value.available) return;
  const error = new Error(value && value.reason || `\u5F53\u524D\u73AF\u5883\u4E0D\u652F\u6301 ${name2}`);
  error.status = 409;
  error.code = "DSM_CAPABILITY_UNAVAILABLE";
  throw error;
}

// src/handle-era-ops.js
import { mkdir as mkdir8, readFile as readFile4, readdir as readdir3, rename as rename8, rm as rm2, stat as stat4, writeFile as writeFile9 } from "node:fs/promises";

// src/zstd-frame.js
import zlib from "node:zlib";
var CHECKSUM_OPTS = { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } };

// src/handle-era-ops.js
var BUSY_PURGE_MESSAGE = "\u4F1A\u8BDD\u6B63\u88AB DSH \u6253\u5F00\uFF0C\u6682\u65F6\u65E0\u6CD5\u5F7B\u5E95\u5220\u9664\uFF1B\u8BF7\u91CD\u542F DSH \u540E\u518D\u8BD5\u3002";
function conflictError(message) {
  const error = new Error(message);
  error.status = 409;
  error.code = "DSM_SESSION_BUSY";
  return error;
}
function failureText(e) {
  return `${e && e.name || ""} ${e && e.message || e}`;
}
function isAlreadyOwned(e) {
  return /already owned/i.test(failureText(e));
}
async function closeQuietly2(handle) {
  try {
    if (handle && typeof handle.close === "function") await handle.close();
  } catch (e) {
  }
}
async function purgeSessionArtifacts(sp, sid, header) {
  const artifacts = await locateSessionArtifacts(sp, header);
  if (!artifacts) {
    const error = new Error("\u65E0\u6CD5\u5B9A\u4F4D\u8BE5\u4F1A\u8BDD\u7684\u7269\u7406\u65E5\u5FD7\u76EE\u5F55\uFF0C\u5DF2\u505C\u6B62\u6C38\u4E45\u5220\u9664");
    error.status = 409;
    throw error;
  }
  let writer = null;
  try {
    writer = await sp.open(sid, "write");
  } catch (e) {
    if (isAlreadyOwned(e)) throw conflictError(BUSY_PURGE_MESSAGE);
    throw e;
  }
  await closeQuietly2(writer);
  writer = null;
  try {
    await rm2(artifacts.sessionDir, { recursive: true, force: true });
  } catch (e) {
    const error = new Error("\u5220\u9664\u4F1A\u8BDD\u65E5\u5FD7\u5931\u8D25\uFF1A" + String(e && e.message || e));
    error.status = 500;
    throw error;
  }
  if (typeof sp.stat === "function") {
    const after = await sp.stat(sid).catch(() => void 0);
    if (after) {
      const error = new Error("\u5220\u9664\u540E\u5B98\u65B9 stat \u4ECD\u80FD\u770B\u5230\u8BE5\u4F1A\u8BDD\uFF0C\u5DF2\u4E2D\u6B62\uFF08\u76EE\u5F55\u53EF\u80FD\u88AB\u5E76\u53D1\u91CD\u5EFA\uFF09");
      error.status = 500;
      throw error;
    }
  }
  return artifacts;
}

// src/lineage.js
var EMPTY_DECODE_LIMIT = 8192;
var LIFECYCLE_EVENT_TYPES = /* @__PURE__ */ new Set([
  "session",
  "permission/preset",
  "sandbox/mode",
  "approval/policy",
  // 0.2.2 起新增的状态/配置事件（0.2.2-rc.5 的 KNOWN_SESSION_EVENT_TYPES 复核，
  // 与 rc.3 逐条一致：rc.4 只动 llm / llm-deepseek / LiveShare，rc.5 只动网页搜索）：
  // 预设选择、模型选择、计划模式、团队模式、工作目录切换等，全部只记录「设置」。
  // 放行它们不影响有内容的会话——本判定要求「所有事件都是噪声」才算空白，
  // 只要有一条 user/assistant/tool 事件就照旧判为非空。
  "agent-preset/selected",
  "model/selection",
  "subagent/model-selection-policy",
  "plan/mode",
  "team/mode",
  "working-directory/change",
  "goal/change",
  "schedule/change",
  "session/end-seed",
  "session/title"
]);
function isInjectedMessage(msg) {
  const src = msg && typeof msg === "object" ? msg.source : null;
  if (!src || typeof src !== "object") return false;
  if (src.form === "instructions") return true;
  return typeof src.kind === "string" && src.kind.startsWith("plugin:");
}
function isNoiseEvent(event) {
  const type = typeof event === "string" ? event : event && typeof event === "object" ? event.type : null;
  if (typeof type !== "string") return false;
  if (LIFECYCLE_EVENT_TYPES.has(type)) return true;
  if (type !== "agent/inbox/spliced") return false;
  const data = event && typeof event === "object" ? event.data : null;
  if (!data || typeof data !== "object") return false;
  const removed = Number(data.removedCount);
  if (Number.isFinite(removed) && removed > 0) return false;
  if (!Array.isArray(data.inserted)) return false;
  if (data.inserted.length === 0) return true;
  return data.inserted.every(isInjectedMessage);
}
function isEmptyEventTypes(events) {
  if (!Array.isArray(events)) return false;
  for (const ev of events) {
    if (!isNoiseEvent(ev)) return false;
  }
  return true;
}
var SUBAGENT_CASCADE_LIMIT = 500;
function subagentDescendantsOf(headers, rootId, limit = SUBAGENT_CASCADE_LIMIT) {
  const root = rootId == null ? "" : String(rootId);
  if (!root) return [];
  const kidsOf = /* @__PURE__ */ new Map();
  for (const h of Array.isArray(headers) ? headers : []) {
    if (!h || typeof h !== "object" || h.id == null || h.origin !== "subagent") continue;
    const id = String(h.id);
    const parent = h.parentSession != null ? String(h.parentSession) : "";
    if (!parent || parent === id) continue;
    if (!kidsOf.has(parent)) kidsOf.set(parent, []);
    kidsOf.get(parent).push(id);
  }
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : SUBAGENT_CASCADE_LIMIT;
  const out = [];
  const visited = /* @__PURE__ */ new Set([root]);
  const queue = [root];
  while (queue.length && out.length < max) {
    const cur = queue.shift();
    for (const kid of kidsOf.get(cur) || []) {
      if (visited.has(kid)) continue;
      visited.add(kid);
      out.push(kid);
      queue.push(kid);
      if (out.length >= max) break;
    }
  }
  return out;
}
function classifyLineage(header) {
  if (!header || typeof header !== "object") return null;
  const origin = header.origin === "subagent" ? "subagent" : null;
  const parentSession = typeof header.parentSession === "string" && header.parentSession ? header.parentSession : null;
  const delegationDepth = Number.isSafeInteger(header.delegationDepth) && header.delegationDepth > 0 ? header.delegationDepth : 0;
  if (!origin && !parentSession) return null;
  return { origin, parentSession, delegationDepth, empty: null };
}
function emptyScanCandidate(sizeBytes) {
  return Number.isFinite(sizeBytes) && sizeBytes <= EMPTY_DECODE_LIMIT;
}

// src/projection-hints.js
function hintsFromValues(values, opts) {
  if (!values || typeof values !== "object") return null;
  const rawTitle = values.title;
  const title = typeof rawTitle === "string" && rawTitle.length > 0 ? rawTitle : null;
  const meta = values.sessionListMetadata;
  const blank = meta && typeof meta === "object" && typeof meta.blank === "boolean" ? meta.blank : null;
  if (title === null && blank === null) return null;
  return { title, blank, fromPredecessor: !!(opts && opts.fromPredecessor) };
}
var FALLBACK_KEYS = Object.freeze(["title", "sessionListMetadata"]);
function readCachedHints(cache, registry, header) {
  if (!cache || typeof cache !== "object" || typeof cache.cachedSnapshot !== "function") return null;
  if (!header || typeof header !== "object") return null;
  let keys;
  try {
    keys = registry && typeof registry.summaryKeys === "function" ? registry.summaryKeys() : FALLBACK_KEYS;
  } catch (e) {
    keys = FALLBACK_KEYS;
  }
  let snap = null;
  try {
    snap = cache.cachedSnapshot(header, keys);
  } catch (e) {
    snap = null;
  }
  if (!snap && typeof cache.cachedPredecessorTitle === "function") {
    try {
      snap = cache.cachedPredecessorTitle(header);
    } catch (e) {
      snap = null;
    }
    return hintsFromValues(snap && snap.values, { fromPredecessor: true });
  }
  return hintsFromValues(snap && snap.values, { fromPredecessor: false });
}
function cachedTitleOf(cache, registry, header) {
  const hints = readCachedHints(cache, registry, header);
  return hints && hints.title ? hints.title : null;
}

// src/index.js
var BUILD_STAMP = true ? "3.8.2-team.4+15515b32" : "dev";
var name = "dsh-sessions-manager";
var inject = ["webServer", "workspaceRegistry", "sessionPersistence", "sessionQuery", "storageDomain"];
var MAX_TITLE = 80;
var STATE_DIR = process.env.DSH_SESSIONS_MANAGER_STAR_DIR || join11(homedir7(), ".dsh", "sessions-manager");
var TRASH_DIR = process.env.DSH_SESSIONS_MANAGER_TRASH_DIR || join11(homedir7(), ".dsh", "sessions-manager-trash");
var TRASH_INDEX = join11(TRASH_DIR, "index.json");
var TRASH_SCHEMA_VERSION = 2;
var DEFAULT_TRASH_SETTINGS = Object.freeze({ retentionDays: 0 });
var FETCH_TOOL_RE = /search|fetch|download|browse/i;
var MAX_FETCHES = 12;
var MAX_FILES = 20;
var MAX_STORAGE_TOP = 50;
function json(res, value, status = 200) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}
function errorStatus(error) {
  return error && Number.isInteger(error.status) ? error.status : 500;
}
function createLimiter(max) {
  let active = 0;
  const queue = [];
  return async function run(fn) {
    if (active >= max) await new Promise((resolve) => queue.push(resolve));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      const next = queue.shift();
      if (next) next();
    }
  };
}
async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    chunks.push(chunk);
    total += chunk.length;
    if (total > 1 << 20) return null;
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}
function parseIds(body) {
  const raw = body && body.sessionIds;
  if (!Array.isArray(raw)) return null;
  const ids = [];
  for (const v of raw) if (typeof v === "string" && isSafeSessionId3(v)) ids.push(v);
  return ids;
}
function isSafeSessionId3(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\\/\0]/.test(value) && value !== "." && value !== "..";
}
function requireSessionId(value) {
  if (!isSafeSessionId3(value)) {
    const error = new Error("\u65E0\u6548\u7684 sessionId");
    error.status = 400;
    throw error;
  }
  return value;
}
function legacyActiveSessionId(context) {
  try {
    const a = context.get("activeSession");
    if (a != null) return a && a.id != null ? a.id : typeof a === "string" ? a : null;
  } catch (e) {
  }
  try {
    const c = context.get("currentSession");
    if (c != null) return c && c.id != null ? c.id : typeof c === "string" ? c : null;
  } catch (e) {
  }
  try {
    const store = context.get("sessions");
    if (store && store.active && store.active.id != null) return store.active.id;
  } catch (e) {
  }
  return null;
}
function getActiveSessionIds(context, tracker) {
  const reported = tracker ? tracker.activeIds() : null;
  if (reported && reported.size) return reported;
  const legacy = legacyActiveSessionId(context);
  return legacy != null ? /* @__PURE__ */ new Set([String(legacy)]) : /* @__PURE__ */ new Set();
}
function apply(ctx) {
  const w = ctx.workspaceRegistry;
  const sp = ctx.sessionPersistence;
  const persistence = createPersistenceAdapter(sp);
  const capabilities = detectCapabilities({ persistence: sp, workspaceRegistry: w });
  const sq = ctx.sessionQuery;
  const dom = () => ctx.storageDomain.get("workspace");
  const authorityTitleCache = /* @__PURE__ */ new Map();
  const metaCache = createSessionMetaCache();
  const titleIndex = createTitleIndexStore({ dir: TRASH_DIR, file: join11(TRASH_DIR, "title-index.json") });
  const emptyIndex = createEmptyScanStore({ dir: TRASH_DIR });
  const activeTracker = createActiveSessionTracker();
  const EMPTY_VERDICT_TTL_MS = 14 * 24 * 3600 * 1e3;
  async function hydrateFromPersist(ids, statsById) {
    const hits = /* @__PURE__ */ new Map();
    if (!ids || !ids.length) return hits;
    let store;
    try {
      store = await titleIndex.entries();
    } catch (e) {
      return hits;
    }
    for (const id of ids) {
      const stat6 = statsById.get(id);
      const entry = store && store[id];
      if (!stat6 || !entry) continue;
      const fp = persistFingerprintOf(stat6);
      if (!fp) continue;
      if (entry.fingerprint === fp && (entry.title || entry.resolved)) {
        hits.set(id, { title: entry.title, cwd: entry.cwd, createdAt: entry.createdAt });
      }
    }
    return hits;
  }
  async function persistDecoded(decoded, statsById) {
    if (!decoded || !decoded.size) return;
    const batch = {};
    const now = Date.now();
    for (const [id, pack] of decoded) {
      if (!pack || !pack.resolved) continue;
      const meta = pack.meta;
      const fp = persistFingerprintOf(statsById.get(id));
      if (!fp) continue;
      batch[id] = { title: meta.title, cwd: meta.cwd, createdAt: meta.createdAt, fingerprint: fp, updatedAt: now, resolved: 1 };
    }
    if (!Object.keys(batch).length) return;
    try {
      await titleIndex.merge(batch);
    } catch (e) {
    }
  }
  function metaFromSnapshot(o) {
    let title = null, createdAt = null, cwd = null;
    if (o) {
      if (o.title && o.title.title) title = String(o.title.title);
      if (o.session) {
        cwd = o.session.cwd || null;
        createdAt = o.session.createdAt || null;
      }
    }
    return { title, cwd, createdAt };
  }
  function unwrapSnapshot(result) {
    if (!result) return null;
    if (result.status === "fulfilled") return result.value || null;
    if (result.status === "rejected") return null;
    return result;
  }
  function projectionTitleOf(liveStore, id) {
    try {
      const reg = ctx.get("sessionProjections");
      if (!reg || typeof reg.cachedSnapshot !== "function") return null;
      const session = liveStore && liveStore.get && liveStore.get(id);
      if (!session) return null;
      const snap = reg.cachedSnapshot(session, ["title"]);
      const title = snap && snap.values ? snap.values.title : null;
      return typeof title === "string" && title.length > 0 ? title : null;
    } catch (e) {
      return null;
    }
  }
  function cachedHintsOf(header) {
    if (!header || typeof header !== "object") return null;
    try {
      return readCachedHints(ctx.get("sessionProjectionCache"), ctx.get("sessionProjections"), header);
    } catch (e) {
      return null;
    }
  }
  function cachedTitleOfHeader(header) {
    try {
      return cachedTitleOf(ctx.get("sessionProjectionCache"), ctx.get("sessionProjections"), header);
    } catch (e) {
      return null;
    }
  }
  function isLiveSession(liveStore, id) {
    try {
      return !!(liveStore && typeof liveStore.get === "function" && liveStore.get(id));
    } catch (e) {
      return false;
    }
  }
  function archivedState() {
    const native = "archivedSessionIds" in w;
    const ids = native ? w.archivedSessionIds : dom()?.global.get()?.archivedSessionIds;
    if (!Array.isArray(ids) || !ids.every(isSafeSessionId3)) throw new Error("Archive directory unavailable");
    return { archivedSessionIds: ids };
  }
  const source = visibleSource(() => ctx.get("visibleSessionDirectory"));
  let previousArchive, previousKey;
  function visibilityKey() {
    const ids = archivedState().archivedSessionIds;
    if (ids === previousArchive && Object.isFrozen(ids)) return previousKey;
    previousArchive = ids;
    return previousKey = JSON.stringify(ids);
  }
  function discardUnverified() {
    knownParents.clear();
    authorityTitleCache.clear();
    metaCache.clear();
    warmQueue.clear();
    warmFail.clear();
    refineQueue.clear();
    emptyScanCache.clear();
  }
  function assertCurrent(key) {
    if (typeof key === "function") {
      key();
      return;
    }
    if (source.current() || key !== visibilityKey()) throw Object.assign(new Error("Archive directory changed"), { status: 409 });
  }
  let knownParents = /* @__PURE__ */ new Map();
  async function directory(history = false) {
    if (!history) {
      try {
        const provider = source.current();
        if (provider) {
          const { entries, confirm } = source.capture(provider);
          const account2 = workspaceAccount(w), live2 = ctx.get("sessions");
          confirm();
          knownParents.clear();
          return { entries, key: confirm, account: account2, live: live2, archived: /* @__PURE__ */ new Set(), directoryComplete: true };
        }
      } catch (error) {
        discardUnverified();
        throw error;
      }
    }
    const key = visibilityKey(), archived = new Set(JSON.parse(key));
    const account = workspaceAccount(w), live = ctx.get("sessions");
    const snapshot = await sessionDirectory({ archived, account, persistence, live, history, knownParents });
    if (!history) assertCurrent(key);
    if (!history) knownParents = new Map(snapshot.entries.map((e) => [e.id, e.header?.parentSession || null]));
    return { ...snapshot, archived, account, live, key };
  }
  async function writeArchived(nextIds) {
    const d = dom();
    if (!d) throw new Error("workspace domain is not open");
    const cur = d.global.get();
    const next = Object.assign({}, cur, { archivedSessionIds: nextIds });
    await d.global.set(next);
    if (w && "state" in w) {
      try {
        w.state = next;
      } catch (e) {
      }
    }
    return next;
  }
  let archiveMutation = Promise.resolve();
  function mutateArchived(mutator) {
    const operation = archiveMutation.then(async () => {
      const state = await archivedState();
      const list = (state.archivedSessionIds || []).map(String);
      const result = await mutator(list);
      if (result.next) await writeArchived(result.next);
      return result.value;
    });
    archiveMutation = operation.catch(() => {
    });
    return operation;
  }
  function buildItem(key, meta, usage, exposeUsage, account) {
    const title = meta.title || null;
    const display = title ? String(title).length > MAX_TITLE ? String(title).slice(0, MAX_TITLE) + "\u2026" : String(title) : null;
    const base = {
      sessionId: key,
      title: display,
      createdAt: meta.createdAt || null,
      ...account.describe(key, meta.cwd)
    };
    if (exposeUsage && usage) {
      if (usage.sizeById && usage.sizeById.has(key)) base.sizeBytes = usage.sizeById.get(key);
      if (usage.mtimeById && usage.mtimeById.has(key)) base.updatedAt = usage.mtimeById.get(key);
    }
    return base;
  }
  const EMPTY_META = { title: null, cwd: null, createdAt: null };
  const WARM_CHUNK = 4;
  const warmQueue = /* @__PURE__ */ new Map();
  let warmRunning = false;
  let warmKickTimer = null;
  const WARM_MAX_ATTEMPTS = 5;
  const warmFail = /* @__PURE__ */ new Map();
  function warmFpOf(stat6) {
    return fingerprintOf(stat6) || persistFingerprintOf(stat6);
  }
  function warmBlocked(id, fp) {
    const rec = warmFail.get(id);
    if (!rec) return 0;
    if (fp && rec.fp && rec.fp !== fp) {
      warmFail.delete(id);
      return 0;
    }
    const now = Date.now();
    return rec.nextAt > now ? rec.nextAt - now : 0;
  }
  function warmMarkFailure(id, stat6, header, scope) {
    const rec = warmFail.get(id) || { count: 0, fp: null, nextAt: 0 };
    rec.count += 1;
    rec.fp = warmFpOf(stat6) || rec.fp;
    if (stat6) rec.stat = stat6;
    if (header) rec.header = header;
    const backoff = rec.count >= WARM_MAX_ATTEMPTS ? 60 * 60 * 1e3 : Math.min(5 * 60 * 1e3, 15 * 1e3 * Math.pow(2, rec.count));
    rec.nextAt = Date.now() + backoff;
    rec.scope = scope;
    warmFail.set(id, rec);
  }
  function warmPendingNow() {
    if (!warmHasApi) return false;
    if (warmRunning || warmQueue.size) return true;
    for (const rec of warmFail.values()) if (rec.nextAt > Date.now()) return true;
    return false;
  }
  let warmRetryTimer = null;
  function scheduleWarmRetry() {
    if (warmRetryTimer) return;
    let soonest = 0;
    for (const rec of warmFail.values()) {
      const wait = rec.nextAt - Date.now();
      if (wait <= 0) {
        soonest = 1;
        break;
      }
      if (!soonest || wait < soonest) soonest = wait;
    }
    if (!soonest) return;
    warmRetryTimer = setTimeout(() => {
      warmRetryTimer = null;
      const now = Date.now();
      for (const [id, rec] of warmFail) {
        if (rec.nextAt <= now && !warmQueue.has(id)) warmQueue.set(id, { scope: rec.scope, stat: rec.stat || null, header: rec.header || null });
      }
      if (warmQueue.size) scheduleWarm();
    }, soonest);
    if (typeof warmRetryTimer.unref === "function") warmRetryTimer.unref();
  }
  function scheduleWarm() {
    if (warmKickTimer || warmRunning) return;
    warmKickTimer = setTimeout(() => {
      warmKickTimer = null;
      runWarm();
    }, 25);
    if (typeof warmKickTimer.unref === "function") warmKickTimer.unref();
  }
  function enqueueWarm(ids, statsById, entryById, scope) {
    if (!ids || !ids.length) return;
    if (!warmHasApi) return;
    for (const id of ids) {
      const key = String(id);
      const stat6 = statsById ? statsById.get(key) || null : null;
      const fp = warmFpOf(stat6);
      if (!fp) continue;
      const blockedMs = warmBlocked(key, fp);
      const entry = entryById ? entryById.get(key) : null;
      const rec = warmFail.get(key);
      if (rec) {
        rec.stat = stat6 || rec.stat;
        if (entry) rec.header = entry.header || rec.header;
      }
      if (blockedMs > 0) continue;
      warmQueue.set(key, {
        scope,
        stat: stat6,
        header: entry && entry.header || null
      });
    }
    if (warmQueue.size) scheduleWarm();
    scheduleWarmRetry();
  }
  async function backfillTrashTitles(decoded) {
    if (!decoded || !decoded.size) return;
    try {
      const items = await readTrash();
      const worth = items.some((t) => !t.title && decoded.get(String(t.sessionId)) && decoded.get(String(t.sessionId)).meta && decoded.get(String(t.sessionId)).meta.title);
      if (!worth) return;
      await mutateTrash((store) => {
        for (const item of store.items) {
          if (item.title) continue;
          const pack = decoded.get(String(item.sessionId));
          const t = pack && pack.meta && pack.meta.title;
          if (t) item.title = String(t);
        }
      });
    } catch (e) {
    }
  }
  async function runWarm() {
    if (warmRunning) return;
    warmRunning = true;
    try {
      while (warmQueue.size) {
        const batch = [...warmQueue.entries()].slice(0, WARM_CHUNK);
        for (const [id] of batch) warmQueue.delete(id);
        try {
          if (source.current()) {
            for (const [id] of batch) warmFail.delete(id);
            continue;
          }
          const scope = visibilityKey();
          const admitted = batch.filter(([, desc]) => desc.scope === scope);
          if (!admitted.length) {
            for (const [id] of batch) warmFail.delete(id);
            continue;
          }
          const ids = admitted.map(([id]) => id);
          const resultById = await projectTitlesStatus(ids);
          const decoded = /* @__PURE__ */ new Map();
          const statsById = /* @__PURE__ */ new Map();
          assertCurrent(scope);
          for (const [id, desc] of admitted) {
            const r = resultById.get(id);
            if (!r || !r.resolved) {
              warmMarkFailure(id, desc.stat, desc.header, scope);
              continue;
            }
            warmFail.delete(id);
            const meta = metaFromSnapshot(r.snapshot || null);
            if (desc.header) {
              if (typeof desc.header.cwd === "string") meta.cwd = desc.header.cwd;
              if (desc.header.createdAt != null) meta.createdAt = desc.header.createdAt;
            }
            metaCache.set(id, desc.stat, meta);
            statsById.set(id, desc.stat);
            decoded.set(id, { meta, resolved: true });
          }
          await persistDecoded(decoded, statsById);
          await backfillTrashTitles(decoded);
        } catch (e) {
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      warmRunning = false;
      if (warmQueue.size) scheduleWarm();
      scheduleWarmRetry();
    }
  }
  async function collectUsage(preloadedEntries, scope) {
    const sizeById = /* @__PURE__ */ new Map();
    const mtimeById = /* @__PURE__ */ new Map();
    const statsById = /* @__PURE__ */ new Map();
    if (typeof scope === "function") {
      scope();
      return { sizeById, mtimeById, statsById, hasActivityData: false };
    }
    let entries = null;
    if (Array.isArray(preloadedEntries)) entries = preloadedEntries;
    else {
      try {
        entries = await persistence.listEntries();
      } catch (e) {
        entries = [];
      }
    }
    if (!Array.isArray(entries)) entries = [];
    const CHUNK = 8;
    for (let i = 0; i < entries.length; i += CHUNK) {
      await Promise.all(entries.slice(i, i + CHUNK).map(async (entry) => {
        const header = entry && entry.header ? entry.header : entry;
        const id = entry && entry.id != null ? String(entry.id) : header && header.id != null ? String(header.id) : null;
        if (!id) return;
        if (entry && typeof entry.revision === "string" && entry.revision) {
          if (Number.isFinite(entry.sizeBytes)) sizeById.set(id, Number(entry.sizeBytes));
          statsById.set(id, Number.isFinite(entry.sizeBytes) ? { revision: entry.revision, sizeBytes: Number(entry.sizeBytes) } : { revision: entry.revision });
          return;
        }
        if (entry && Number.isFinite(entry.sizeBytes)) sizeById.set(id, Number(entry.sizeBytes));
        try {
          const loc = persistence.locate(header);
          if (!loc || typeof loc.path !== "string" || !loc.path) return;
          const st = await stat5(loc.path);
          if (!st) return;
          if (typeof st.size === "number") sizeById.set(id, st.size);
          if (typeof st.mtimeMs === "number" && st.mtimeMs > 0) {
            mtimeById.set(id, Math.floor(st.mtimeMs));
            statsById.set(id, { mtimeMs: Math.floor(st.mtimeMs), size: typeof st.size === "number" ? st.size : void 0 });
          }
        } catch (e) {
        }
      }));
    }
    return { sizeById, mtimeById, statsById, hasActivityData: mtimeById.size > 0 };
  }
  async function restoreOne(sid) {
    requireSessionId(sid);
    return mutateArchived(async (list) => {
      if (!list.includes(sid)) return { next: null, value: { ok: true, restored: false } };
      if (typeof w.unarchiveSession === "function") {
        await w.unarchiveSession(sid);
        return { next: null, value: { ok: true, restored: true } };
      }
      if ("archivedSessionIds" in w) throw new Error("Native unarchive unavailable");
      return { next: list.filter((id) => id !== sid), value: { ok: true, restored: true } };
    });
  }
  let trashMutation = Promise.resolve();
  function normalizeTrashStore(raw) {
    if (Array.isArray(raw)) return { schemaVersion: TRASH_SCHEMA_VERSION, settings: { ...DEFAULT_TRASH_SETTINGS }, items: raw, purgedSessionIds: [] };
    const settings = raw && typeof raw.settings === "object" ? raw.settings : {};
    const retentionDays = Number.isInteger(settings.retentionDays) && settings.retentionDays >= 0 ? settings.retentionDays : 0;
    return {
      schemaVersion: TRASH_SCHEMA_VERSION,
      settings: { retentionDays },
      items: raw && Array.isArray(raw.items) ? raw.items : [],
      purgedSessionIds: raw && Array.isArray(raw.purgedSessionIds) ? [...new Set(raw.purgedSessionIds.filter(isSafeSessionId3).map(String))] : []
    };
  }
  async function readTrashStore() {
    try {
      return normalizeTrashStore(JSON.parse(readFileSync6(TRASH_INDEX, "utf8")));
    } catch (e) {
      return normalizeTrashStore(null);
    }
  }
  async function readTrash() {
    return (await readTrashStore()).items;
  }
  async function writeTrashStore(store) {
    await mkdir9(TRASH_DIR, { recursive: true });
    const tmp = join11(TRASH_DIR, `.index-${process.pid}-${Date.now()}.tmp`);
    await writeFile10(tmp, JSON.stringify(normalizeTrashStore(store), null, 2), { encoding: "utf8", mode: 384 });
    await rename9(tmp, TRASH_INDEX);
  }
  function mutateTrash(mutator) {
    const operation = trashMutation.then(async () => {
      const store = await readTrashStore();
      const result = await mutator(store);
      await writeTrashStore(store);
      return result;
    });
    trashMutation = operation.catch(() => {
    });
    return operation;
  }
  const stars = createStarIndex();
  const tags = createTagIndex();
  const savedFilters = createSavedFilters();
  const pendingMoves = createPendingMoveStore();
  const moveNotices = createMoveNoticeStore();
  const autoArchive = createAutoArchiveStore();
  sweepStaleStateTemps([STATE_DIR, TRASH_DIR], {}).catch(() => {
  });
  async function gcStars(validIds) {
    try {
      const store = await stars.read();
      const valid = new Set(validIds.map(String));
      const gone = store.starredSessionIds.filter((id) => !valid.has(id));
      if (gone.length) await stars.removeIds(gone);
    } catch (e) {
    }
  }
  async function gcTags(validIds) {
    try {
      const store = await tags.read();
      const valid = new Set(validIds.map(String));
      const gone = Object.keys(store.assignments).filter((id) => !valid.has(id));
      if (gone.length) await tags.removeIds(gone);
    } catch (e) {
    }
  }
  async function deleteOne(sid, opts = {}) {
    requireSessionId(sid);
    let header = null;
    let cwd = null;
    let title = null;
    let removedPath = null;
    let persistenceEntry = null;
    try {
      const entries = Array.isArray(opts.entries) ? opts.entries : await persistence.listEntries();
      const found = entries.find((entry) => entry.id === sid) || null;
      persistenceEntry = found;
      header = found ? found.header : null;
      if (header) {
        const loc = await persistence.locateVerified(header).catch(() => null);
        if (loc && typeof loc.path === "string") removedPath = loc.path;
        cwd = header.cwd || null;
        title = header.title || header.meta && header.meta.title || null;
      }
      if (!title) {
        try {
          const delStat = persistenceEntry && typeof persistenceEntry.revision === "string" && persistenceEntry.revision ? { revision: persistenceEntry.revision, sizeBytes: Number.isFinite(persistenceEntry.sizeBytes) ? Number(persistenceEntry.sizeBytes) : void 0 } : removedPath ? await stat5(removedPath).then((st) => ({ mtimeMs: st.mtimeMs, size: st.size })) : null;
          if (delStat) {
            const m = metaCache.get(sid, delStat) || (await hydrateFromPersist([sid], /* @__PURE__ */ new Map([[sid, delStat]]))).get(sid);
            if (m && m.title) title = String(m.title);
          }
        } catch (e) {
        }
        if (!title) {
          const at = authorityTitleCache.get(sid);
          if (at) title = String(at);
        }
      }
    } catch (e) {
    }
    if (!header && !removedPath) {
      const error = new Error("\u627E\u4E0D\u5230\u8BE5\u4F1A\u8BDD");
      error.status = 404;
      throw error;
    }
    const archived = await mutateArchived((list) => ({ next: null, value: list.includes(sid) }));
    if (!archived) {
      await archiveOne(sid);
    }
    await mutateTrash((store) => {
      const entry = {
        // v3.6.2 #7：不再把 cwd/裸 id 冒充标题永久定格——存 null，预热解出后
        // backfillTrashTitles 补写；渲染端（t.title || t.sessionId）自然降级。
        sessionId: sid,
        title: title || null,
        cwd: cwd || null,
        header: header || null,
        originalPath: removedPath || null,
        sizeBytes: persistenceEntry && Number.isFinite(persistenceEntry.sizeBytes) ? persistenceEntry.sizeBytes : null,
        wasArchived: archived,
        deletedAt: Date.now()
      };
      if (opts.cascadeFrom) entry.cascadeFrom = String(opts.cascadeFrom);
      const at = store.items.findIndex((t) => String(t.sessionId) === sid);
      if (at >= 0) store.items[at] = entry;
      else store.items.push(entry);
      store.purgedSessionIds = store.purgedSessionIds.filter((id) => id !== sid);
    });
    return { ok: true, trashed: true };
  }
  function subagentDescendantIdsFrom(entries, rootId) {
    const headers = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (entry && entry.header) headers.push(entry.header);
    }
    return subagentDescendantsOf(headers, rootId);
  }
  async function deleteWithSubagents(sid, opts = {}) {
    let entries = Array.isArray(opts.entries) ? opts.entries : null;
    if (!entries) {
      try {
        entries = await persistence.listEntries();
      } catch (e) {
        entries = null;
      }
    }
    const out = await deleteOne(sid, { entries });
    const cascade = opts.cascade !== false;
    if (!cascade || !entries) return { ...out, cascaded: 0, cascadedIds: [] };
    const kids = subagentDescendantIdsFrom(entries, sid);
    let alreadyTrashed = null;
    try {
      const store = await readTrashStore();
      alreadyTrashed = new Set(store.items.map((t) => String(t.sessionId)));
    } catch (e) {
      alreadyTrashed = null;
    }
    const cascadedIds = [];
    for (const kid of kids) {
      if (alreadyTrashed && alreadyTrashed.has(String(kid))) continue;
      try {
        await deleteOne(kid, { entries, cascadeFrom: sid });
        metaCache.invalidate(kid);
        cascadedIds.push(kid);
      } catch (e) {
      }
    }
    return { ...out, cascaded: cascadedIds.length, cascadedIds };
  }
  async function cascadeTrashChildren(sid, op) {
    let kids = [];
    try {
      const store = await readTrashStore();
      kids = store.items.filter((t) => String(t.cascadeFrom || "") === String(sid)).map((t) => String(t.sessionId));
    } catch (e) {
      return [];
    }
    const results = [];
    for (const kid of kids) {
      try {
        results.push({ sessionId: kid, ok: true, ...await op(kid) });
        metaCache.invalidate(kid);
      } catch (e) {
        results.push({ sessionId: kid, ok: false, error: String(e && e.message || e) });
      }
    }
    return results;
  }
  async function verifyTrashRestore(sid) {
    const sessions = ctx.get("sessions");
    if (sessions && sessions.get && sessions.get(sid)) {
      return { ok: true, workspaceGone: false, verified: true };
    }
    let exists = false;
    let header = null;
    try {
      const stat6 = await persistence.statSession(sid);
      if (stat6) {
        exists = true;
        header = stat6.header;
      }
    } catch (e) {
    }
    if (!exists) {
      try {
        const entries = await persistence.listEntries();
        const found = entries.find((entry2) => entry2.id === sid);
        if (found) {
          exists = true;
          header = found.header;
        }
      } catch (e) {
      }
    }
    if (!exists) {
      const store2 = await readTrashStore();
      if (store2.purgedSessionIds.map(String).includes(sid)) {
        return { ok: false, status: 410, code: "DSM_SESSION_PURGED", message: "\u8BE5\u4F1A\u8BDD\u5DF2\u5F7B\u5E95\u5220\u9664\uFF0C\u65E0\u6CD5\u4ECE\u56DE\u6536\u7AD9\u6062\u590D" };
      }
      return { ok: false, status: 409, code: "DSM_SESSION_MISSING", message: "\u5E95\u5C42\u4F1A\u8BDD\u5DF2\u4E0D\u5B58\u5728\uFF08\u53EF\u80FD\u88AB\u5916\u90E8\u5220\u9664\u6216\u91CD\u5EFA\uFF09\uFF0C\u65E0\u6CD5\u6062\u590D" };
    }
    let verified = false;
    const store = await readTrashStore();
    const entry = store.items.find((t) => String(t.sessionId) === sid);
    let originalPath = entry && typeof entry.originalPath === "string" ? entry.originalPath : null;
    let repairedPath = null;
    if (!originalPath && header) {
      const loc = await persistence.locateVerified(header).catch(() => null);
      if (loc && typeof loc.path === "string") {
        originalPath = loc.path;
        repairedPath = loc.path;
      }
    }
    if (originalPath) {
      let existsOnDisk2 = await stat5(originalPath).then(() => true).catch(() => false);
      if (!existsOnDisk2 && header) {
        const loc = await persistence.locateVerified(header).catch(() => null);
        if (loc && typeof loc.path === "string" && loc.path !== originalPath) {
          originalPath = loc.path;
          repairedPath = loc.path;
          existsOnDisk2 = true;
        }
      }
      if (!existsOnDisk2) {
        return { ok: false, status: 409, code: "DSM_SESSION_LOG_MISSING", message: "\u56DE\u6536\u7AD9\u7D22\u5F15\u4ECD\u8BB0\u5F55\u8BE5\u4F1A\u8BDD\uFF0C\u4F46\u5176\u65E5\u5FD7\u6587\u4EF6\u5DF2\u6D88\u5931\uFF08\u53EF\u80FD\u88AB\u5916\u90E8\u79FB\u52A8\u6216\u5220\u9664\uFF09" };
      }
      verified = true;
    }
    const { workspaceGone } = workspaceAccount(w).describe(sid, header?.cwd || entry?.cwd);
    return { ok: true, workspaceGone, verified, repairedPath };
  }
  async function restoreFromTrash(sid) {
    requireSessionId(sid);
    requireCapability(capabilities, "restoreIndexedSession");
    let outcome = null;
    await mutateTrash(async (store) => {
      const entry = store.items.find((t) => String(t.sessionId) === sid);
      if (!entry) {
        if (store.purgedSessionIds.map(String).includes(sid)) {
          const error2 = new Error("\u8BE5\u4F1A\u8BDD\u5DF2\u5F7B\u5E95\u5220\u9664\uFF0C\u65E0\u6CD5\u4ECE\u56DE\u6536\u7AD9\u6062\u590D");
          error2.status = 410;
          error2.code = "DSM_SESSION_PURGED";
          throw error2;
        }
        const error = new Error("\u56DE\u6536\u7AD9\u4E2D\u627E\u4E0D\u5230\u8BE5\u4F1A\u8BDD\uFF08\u53EF\u80FD\u5DF2\u6062\u590D\u8FC7\uFF09");
        error.status = 404;
        error.code = "DSM_TRASH_NOT_FOUND";
        throw error;
      }
      const verification = await verifyTrashRestore(sid);
      if (!verification.ok) {
        const error = new Error(verification.message);
        error.status = verification.status;
        error.code = verification.code;
        throw error;
      }
      if (entry.wasArchived === false) await restoreOne(sid);
      store.items = store.items.filter((t) => String(t.sessionId) !== sid);
      store.purgedSessionIds = store.purgedSessionIds.filter((id) => id !== sid);
      outcome = { ok: true, restored: true, workspaceGone: verification.workspaceGone, verified: verification.verified };
    });
    return outcome || { ok: true, restored: true };
  }
  async function purgeFromTrash(sid) {
    requireSessionId(sid);
    requireCapability(capabilities, "purge");
    let purged = false;
    await mutateTrash(async (store) => {
      const entry = store.items.find((t) => String(t.sessionId) === sid);
      if (!entry) {
        const error = new Error("\u56DE\u6536\u7AD9\u4E2D\u627E\u4E0D\u5230\u8BE5\u4F1A\u8BDD");
        error.status = 404;
        throw error;
      }
      let target = null;
      let locatedHeader = null;
      try {
        const entries = await persistence.listEntries();
        const current = entries.find((entry2) => entry2.id === sid);
        locatedHeader = current ? current.header : null;
        const located = current ? await persistence.locateVerified(current.header) : null;
        if (located && typeof located.path === "string") target = located.path;
      } catch (e) {
      }
      if (!locatedHeader && typeof persistence.statSession === "function") {
        try {
          const snap = await persistence.statSession(sid);
          if (snap && snap.header) {
            locatedHeader = snap.header;
            const located = await persistence.locateVerified(snap.header);
            if (located && typeof located.path === "string") target = located.path;
          }
        } catch (e) {
        }
      }
      if (!target && typeof entry.originalPath === "string") {
        const ok = await stat5(entry.originalPath).then(() => true).catch(() => false);
        if (ok) target = entry.originalPath;
      }
      if (!target) {
        const error = new Error("\u65E0\u6CD5\u786E\u8BA4\u8BE5\u4F1A\u8BDD\u7684\u7269\u7406\u65E5\u5FD7\u4F4D\u7F6E\uFF08\u65E5\u5FD7\u53EF\u80FD\u5DF2\u88AB\u5916\u90E8\u79FB\u52A8\u6216\u5220\u9664\uFF09\uFF0C\u5DF2\u505C\u6B62\u6C38\u4E45\u5220\u9664");
        error.status = 409;
        error.code = "DSM_SESSION_LOG_MISSING";
        throw error;
      }
      const targetOwnsSession = pathOwnsSession(target, sid);
      if (target && !targetOwnsSession) {
        const error = new Error("\u65E5\u5FD7\u8DEF\u5F84\u4E0E\u4F1A\u8BDD ID \u4E0D\u5339\u914D\uFF0C\u5DF2\u505C\u6B62\u6C38\u4E45\u5220\u9664");
        error.status = 409;
        throw error;
      }
      if (!store.purgedSessionIds.includes(sid)) store.purgedSessionIds.push(sid);
      await writeTrashStore(store);
      try {
        const sessions = ctx.get("sessions");
        const liveSession = sessions && sessions.get && sessions.get(sid);
        if (liveSession && typeof sessions.flush === "function") await sessions.flush(liveSession);
        const entered = sessions && sessions.store && sessions.store.get && sessions.store.get(sid);
        if (liveSession && (!entered || typeof entered.detach !== "function")) throw new Error("\u5BBF\u4E3B\u672A\u63D0\u4F9B live Session detach \u80FD\u529B");
        if (entered && typeof entered.detach === "function") entered.detach();
        const retirement = sp && sp.retirements && sp.retirements.get && sp.retirements.get(sid);
        if (retirement && typeof retirement.then === "function") await retirement;
      } catch (e) {
        const error = new Error("\u65E0\u6CD5\u4ECE\u5BBF\u4E3B\u5185\u5B58\u79FB\u9664\u4F1A\u8BDD\uFF0C\u5DF2\u505C\u6B62\u6C38\u4E45\u5220\u9664\uFF1A" + String(e && e.message || e));
        error.status = 409;
        throw error;
      }
      if (target && persistence.kind === "session-handle" && locatedHeader) {
        await purgeSessionArtifacts(sp, sid, locatedHeader);
      } else if (target) {
        try {
          await unlink2(target);
        } catch (e) {
          if (e && e.code !== "ENOENT") throw new Error("\u5220\u9664\u6587\u4EF6\u5931\u8D25\uFF1A" + String(e && e.message || e));
        }
        try {
          const dir = dirname3(target);
          for (const name2 of await readdir4(dir)) {
            if (name2 === basename2(target)) continue;
            if (!/^session(\.v\d+)?\.jsonl(\.zstd|\.zst)?$/.test(name2)) continue;
            try {
              await unlink2(join11(dir, name2));
            } catch (e) {
            }
          }
        } catch (e) {
        }
      }
      {
        let stillThere = await stat5(target).then(() => true).catch(() => false);
        if (!stillThere) {
          try {
            const names = await readdir4(dirname3(target));
            stillThere = names.some((n) => /^session(\.v\d+)?\.jsonl(\.zstd|\.zst)?$/.test(n));
          } catch (e) {
          }
        }
        if (stillThere) {
          store.purgedSessionIds = store.purgedSessionIds.filter((id) => String(id) !== sid);
          try {
            await writeTrashStore(store);
          } catch (e) {
          }
          const error = new Error("\u65E5\u5FD7\u6587\u4EF6\u4ECD\u5728\u78C1\u76D8\u4E0A\uFF0C\u5F7B\u5E95\u5220\u9664\u672A\u5B8C\u6210\uFF1B\u56DE\u6536\u7AD9\u6761\u76EE\u5DF2\u4FDD\u7559\uFF0C\u53EF\u91CD\u8BD5");
          error.status = 409;
          error.code = "DSM_PURGE_INCOMPLETE";
          throw error;
        }
      }
      try {
        for (const ent of w.list()) {
          if (ent.sessionIds.includes(sid)) {
            try {
              await ent.detachSession(sid);
            } catch (e) {
            }
          }
        }
      } catch (e) {
      }
      await restoreOne(sid);
      store.items = store.items.filter((t) => String(t.sessionId) !== sid);
      purged = true;
    });
    if (!purged) throw new Error("\u5F7B\u5E95\u5220\u9664\u5931\u8D25");
    try {
      await stars.removeIds([sid]);
    } catch (e) {
    }
    try {
      await tags.removeIds([sid]);
    } catch (e) {
    }
    return { ok: true, purged: true };
  }
  async function trashSettings(next) {
    if (next === void 0) return (await readTrashStore()).settings;
    const days = Number(next.retentionDays);
    if (!Number.isInteger(days) || ![0, 7, 30, 90].includes(days)) {
      const error = new Error("retentionDays \u4EC5\u652F\u6301 0\u30017\u300130\u300190");
      error.status = 400;
      throw error;
    }
    await mutateTrash((store) => {
      store.settings = { retentionDays: days };
    });
    return (await readTrashStore()).settings;
  }
  async function cleanupExpiredTrash() {
    if (!capabilities.actions.purge.available) return 0;
    const store = await readTrashStore();
    const days = store.settings.retentionDays;
    if (!days) return 0;
    const cutoff = Date.now() - days * 864e5;
    const ids = store.items.filter((item) => Number(item.deletedAt) > 0 && Number(item.deletedAt) < cutoff).map((item) => String(item.sessionId));
    let count = 0;
    for (const sid of ids) {
      try {
        await purgeFromTrash(sid);
        count++;
      } catch (e) {
      }
    }
    return count;
  }
  async function listWorkspaces() {
    const out = [];
    try {
      for (const ent of w.list()) out.push({ workspaceId: ent.id, title: ent.title, path: ent.path });
    } catch (e) {
    }
    return out;
  }
  async function archiveOne(sid) {
    requireSessionId(sid);
    return mutateArchived(async (list) => {
      if (list.includes(sid)) return { next: null, value: { ok: true, archived: false } };
      await w.archiveSession(sid);
      return { next: null, value: { ok: true, archived: true } };
    });
  }
  const warmHasApi = typeof sq.readTitleSnapshots === "function" || typeof sq.readTitleSnapshot === "function";
  async function projectTitlesStatus(ids) {
    const out = /* @__PURE__ */ new Map();
    const markAll = (resolved) => {
      for (const id of ids) out.set(String(id), { resolved, snapshot: null });
    };
    if (!ids || !ids.length) return out;
    if (!warmHasApi) {
      markAll(false);
      return out;
    }
    if (typeof sq.readTitleSnapshots === "function") {
      let results = null;
      try {
        results = await sq.readTitleSnapshots(ids);
      } catch (e) {
        results = null;
      }
      if (Array.isArray(results)) {
        results.forEach((result, index) => {
          const id = String(ids[index]);
          if (result && result.status === "fulfilled") out.set(id, { resolved: true, snapshot: unwrapSnapshot(result) });
          else if (result && result.status === "rejected") out.set(id, { resolved: false, snapshot: null });
          else if (result) out.set(id, { resolved: true, snapshot: unwrapSnapshot(result) });
          else out.set(id, { resolved: false, snapshot: null });
        });
        for (const id of ids) if (!out.has(String(id))) out.set(String(id), { resolved: false, snapshot: null });
        return out;
      }
    }
    if (typeof sq.readTitleSnapshot === "function") {
      for (const raw of ids) {
        const id = String(raw);
        try {
          const r = await sq.readTitleSnapshot(id);
          if (r && r.status === "rejected") out.set(id, { resolved: false, snapshot: null });
          else out.set(id, { resolved: true, snapshot: unwrapSnapshot(r) });
        } catch (e) {
          out.set(id, { resolved: false, snapshot: null });
        }
      }
      return out;
    }
    markAll(false);
    return out;
  }
  async function allSessionItemsDetailed(opts = {}) {
    const history = opts.includeArchived === true || opts.onlyArchived === true;
    const { entries, directoryComplete, account, live, key, archived: currentArchived } = await directory(history);
    const entryById = new Map(entries.map((e) => [e.id, e]));
    const ids = [...entryById.keys()];
    let hiddenIds = /* @__PURE__ */ new Set();
    try {
      const store = await readTrashStore();
      const present = new Set(ids);
      hiddenIds = /* @__PURE__ */ new Set([
        ...store.items.map((t) => String(t.sessionId)),
        ...store.purgedSessionIds.map(String).filter((id) => !present.has(id))
      ]);
    } catch (e) {
    }
    const visibleIds = ids.filter((id) => !hiddenIds.has(id));
    if (history) {
      const usage2 = await collectUsage(entries, key);
      const items2 = visibleIds.filter((id) => !opts.onlyArchived || currentArchived.has(id)).map((id) => {
        const h = entryById.get(id)?.header;
        const title = projectionTitleOf(live, id) || cachedTitleOfHeader(h) || null;
        return { ...buildItem(id, { ...h, title }, usage2, !!opts.usage, account), archived: currentArchived.has(id) };
      });
      const { starredSessionIds } = await stars.read(), starred = new Set(starredSessionIds);
      const tagStore = await tags.read();
      for (const item of items2) {
        item.starred = starred.has(item.sessionId);
        item.tags = tagStore.assignments[item.sessionId] || [];
      }
      return { items: items2, usage: usage2, directoryComplete };
    }
    await retireHidden(key, new Set(visibleIds));
    const usage = await collectUsage(entries, key);
    assertCurrent(key);
    const statsById = new Map(visibleIds.map((id) => [
      id,
      usage.statsById && usage.statsById.get(id) || { mtimeMs: usage.mtimeById.get(id), size: usage.sizeById.get(id) }
    ]));
    const { cached, missing } = metaCache.partition(visibleIds, statsById);
    const projectionMeta = /* @__PURE__ */ new Map();
    const unresolved = [];
    for (const id of missing) {
      const entry = entryById.get(id);
      const header = entry && entry.header ? entry.header : null;
      const title = projectionTitleOf(live, id) || (isLiveSession(live, id) ? null : cachedTitleOfHeader(header));
      if (title == null) {
        unresolved.push(id);
        continue;
      }
      const meta = {
        title,
        cwd: header && typeof header.cwd === "string" && header.cwd ? header.cwd : null,
        createdAt: header && header.createdAt != null ? header.createdAt : null
      };
      projectionMeta.set(id, meta);
      metaCache.set(id, statsById.get(id), meta);
    }
    const persisted = await hydrateFromPersist(unresolved, statsById);
    for (const [id, meta] of persisted) {
      assertCurrent(key);
      const entry = entryById.get(id);
      const header = entry && entry.header ? entry.header : null;
      metaCache.set(id, statsById.get(id), {
        title: meta.title,
        cwd: header && typeof header.cwd === "string" && header.cwd ? header.cwd : meta.cwd,
        createdAt: header && header.createdAt != null ? header.createdAt : meta.createdAt
      });
    }
    const stillMissing = unresolved.filter((id) => !persisted.has(id));
    assertCurrent(key);
    if (stillMissing.length) enqueueWarm(stillMissing, statsById, entryById, key);
    const items = [];
    for (const id of visibleIds) {
      let meta = metaCache.get(id, statsById.get(id)) || persisted.get(id) || projectionMeta.get(id) || null;
      if (!meta) {
        meta = { title: null, cwd: null, createdAt: null };
        const entry = entryById.get(id);
        const header = entry && entry.header ? entry.header : null;
        if (header) {
          if (typeof header.cwd === "string") meta.cwd = header.cwd;
          if (header.createdAt != null) meta.createdAt = header.createdAt;
        }
      }
      const it = buildItem(id, meta, usage, !!opts.usage, account);
      items.push({ ...it, archived: currentArchived.has(it.sessionId) });
    }
    let starredSet = /* @__PURE__ */ new Set();
    let tagIdsBySession = /* @__PURE__ */ new Map();
    try {
      starredSet = new Set((await stars.read()).starredSessionIds);
      const tagStore = await tags.read();
      const knownTagIds = new Set(tagStore.tags.map((t) => t.id));
      for (const [sid, list] of Object.entries(tagStore.assignments)) {
        const kept = list.filter((id) => knownTagIds.has(id));
        if (kept.length) tagIdsBySession.set(sid, kept);
      }
    } catch (e) {
    }
    for (const it of items) {
      it.starred = starredSet.has(String(it.sessionId));
      it.tags = tagIdsBySession.get(String(it.sessionId)) || [];
    }
    if (directoryComplete && typeof key !== "function") {
      await gcStars(ids);
      await gcTags(ids);
    }
    assertCurrent(key);
    return { items, usage, directoryComplete, key };
  }
  async function allSessionItems(opts = {}) {
    return (await allSessionItemsDetailed(opts)).items;
  }
  async function buildStorage(opts = {}) {
    const { items, directoryComplete, key } = await allSessionItemsDetailed({ usage: true });
    assertCurrent(key);
    const raw = Number(opts && opts.topN);
    const topN = Number.isInteger(raw) && raw > 0 ? Math.min(raw, MAX_STORAGE_TOP) : 10;
    return { payload: { ...aggregateStorage(items, { topN }), directoryComplete }, key };
  }
  async function autoArchiveSweep(opts = {}) {
    const store = await autoArchive.read();
    const days = store.settings.inactiveDays;
    if (!days) return { ok: true, skipped: "disabled", archived: 0 };
    const now = Date.now();
    if (!(opts && opts.force) && autoArchive.isFresh(store, now)) {
      return { ok: true, skipped: "throttled", archived: 0, lastRunAt: store.lastRunAt, lastArchivedCount: store.lastArchivedCount };
    }
    const { items, usage, key } = await allSessionItemsDetailed({ usage: true });
    assertCurrent(key);
    if (!usage.hasActivityData) {
      return {
        ok: true,
        skipped: "no-activity-data",
        archived: 0,
        note: "\u5F53\u524D DSH \u7248\u672C\u672A\u63D0\u4F9B\u53EF\u9760\u7684\u6700\u540E\u6D3B\u8DC3\u65F6\u95F4\uFF0C\u81EA\u52A8\u5F52\u6863\u5DF2\u8DF3\u8FC7\uFF1B\u4E0D\u4F1A\u57FA\u4E8E\u731C\u6D4B\u5F52\u6863\u4EFB\u4F55\u4F1A\u8BDD\u3002"
      };
    }
    const candidates = pickInactiveCandidates(items, {
      inactiveDays: days,
      skipStarred: store.settings.skipStarred,
      activeSessionIds: [...getActiveSessionIds(ctx, activeTracker)],
      now
    });
    let archived = 0;
    const failed = [];
    for (const sid of candidates) {
      try {
        const result = await archiveOne(sid);
        if (result && result.archived) archived++;
      } catch (e) {
        failed.push({ sessionId: sid, error: String(e && e.message || e) });
      }
    }
    await autoArchive.recordRun(archived, now);
    return { ok: true, archived, candidates: candidates.length, failed, lastRunAt: now };
  }
  let prunedKey = null;
  async function retireHidden(key, visible) {
    assertCurrent(key);
    metaCache.retain(visible);
    for (const map of [authorityTitleCache, warmQueue, warmFail, emptyScanCache, refineQueue]) {
      for (const id of map.keys()) if (!visible.has(id)) {
        map.delete(id);
        metaCache.invalidate(id);
      }
    }
    if (prunedKey === key) return;
    if (key !== "[]") {
      for (const index of [titleIndex, emptyIndex]) {
        const dropped = Object.keys(await index.entries()).filter((id) => !visible.has(id));
        assertCurrent(key);
        for (const id of dropped) metaCache.invalidate(id);
        await index.remove(dropped);
      }
    }
    prunedKey = typeof key === "function" ? null : key;
    assertCurrent(key);
  }
  async function sidebarAuthority() {
    const snapshot = await directory();
    const { account, live: sessions, directoryComplete, key } = snapshot;
    const store = await readTrashStore();
    const trash = new Set(store.items.map((item) => item.sessionId));
    const entries = snapshot.entries.filter((e) => !trash.has(e.id));
    const ids = entries.map((e) => e.id);
    await retireHidden(key, new Set(ids));
    const present = new Set(ids);
    const activeTombstones = store.purgedSessionIds.map(String).filter((id) => !present.has(id));
    const hintsById = /* @__PURE__ */ new Map();
    for (const entry of entries) {
      const hints = cachedHintsOf(entry.header);
      if (hints) hintsById.set(String(entry.id), hints);
    }
    if (ids.length) {
      const usage = await collectUsage(entries, key);
      assertCurrent(key);
      const entryById = new Map(entries.map((entry) => [entry.id, entry]));
      const statsById = new Map(ids.map((id) => [
        id,
        usage.statsById && usage.statsById.get(id) || { mtimeMs: usage.mtimeById.get(id), size: usage.sizeById.get(id) }
      ]));
      const { cached, missing } = metaCache.partition(ids, statsById);
      const projectionMeta = /* @__PURE__ */ new Map();
      const unresolved = [];
      for (const id of missing) {
        const entry = entryById.get(id);
        const header = entry && entry.header ? entry.header : null;
        const hints = hintsById.get(id) || null;
        const title = projectionTitleOf(sessions, id) || (isLiveSession(sessions, id) ? null : hints && hints.title ? hints.title : null);
        if (title == null) {
          unresolved.push(id);
          continue;
        }
        const meta = {
          title,
          cwd: header && typeof header.cwd === "string" && header.cwd ? header.cwd : null,
          createdAt: header && header.createdAt != null ? header.createdAt : null
        };
        projectionMeta.set(id, meta);
        metaCache.set(id, statsById.get(id), meta);
      }
      const persisted = await hydrateFromPersist(unresolved, statsById);
      assertCurrent(key);
      for (const [id, meta] of persisted) {
        const entry = entryById.get(id);
        const header = entry && entry.header ? entry.header : null;
        metaCache.set(id, statsById.get(id), {
          title: meta.title,
          cwd: header && typeof header.cwd === "string" && header.cwd ? header.cwd : meta.cwd,
          createdAt: header && header.createdAt != null ? header.createdAt : meta.createdAt
        });
      }
      const rest = unresolved.filter((id) => !persisted.has(id));
      assertCurrent(key);
      if (rest.length) enqueueWarm(rest, statsById, entryById, key);
      for (const id of ids) {
        const meta = metaCache.get(id, statsById.get(id)) || persisted.get(id) || projectionMeta.get(id) || null;
        if (meta && meta.title) authorityTitleCache.set(id, String(meta.title));
      }
    }
    const lineage = {};
    const refineWanted = [];
    let emptyStore = null;
    try {
      emptyStore = await emptyIndex.entries();
    } catch (e) {
      emptyStore = null;
    }
    assertCurrent(key);
    const nowTs = Date.now();
    for (const entry of entries) {
      const id = String(entry.id);
      const size = entry && Number.isFinite(entry.sizeBytes) ? entry.sizeBytes : null;
      const hints = hintsById.get(id) || null;
      const candidate = emptyScanCandidate(size);
      let verdict = null;
      if (hints && hints.blank === false) {
        verdict = false;
      } else if (!candidate) {
        if (size !== null) verdict = false;
      } else {
        const mem = emptyScanCache.get(id);
        if (mem && mem.sizeBytes === size) {
          verdict = !!mem.empty;
        } else {
          const rec = emptyStore && emptyStore[id];
          if (rec && rec.fingerprint === `sz:${size}` && nowTs - (rec.updatedAt || 0) <= EMPTY_VERDICT_TTL_MS) {
            verdict = rec.empty === 1;
            emptyScanCache.set(id, { sizeBytes: size, empty: verdict });
          }
        }
        if (verdict === null && refineCapable() && !refineQueue.has(id)) refineWanted.push({ id, sizeBytes: size });
      }
      const info = classifyLineage(entry.header);
      if (info) lineage[id] = { origin: info.origin, parentSession: info.parentSession, delegationDepth: info.delegationDepth, empty: verdict };
      else if (verdict === true) lineage[id] = { origin: null, parentSession: null, delegationDepth: 0, empty: true };
    }
    assertCurrent(key);
    enqueueRefine(refineWanted, key);
    for (const key2 of emptyScanCache.keys()) {
      const rec = emptyScanCache.get(key2);
      if (!rec || !emptyScanCandidate(rec.sizeBytes)) emptyScanCache.delete(key2);
    }
    const payload = {
      visibleSessionIds: ids,
      directoryComplete,
      titles: Object.fromEntries(ids.filter((id) => authorityTitleCache.has(id)).map((id) => [id, authorityTitleCache.get(id)])),
      trashedSessionIds: store.items.map((item) => String(item.sessionId)),
      // issue #16：回收站按 cwd 的条数。折叠分组下上游把 group.sessions 收回成
      // 空数组，client 拿不到成员 id，只能用「组内会话总数 − 本组回收站条数」
      // 还原展开按钮该显示的数字；有了这份统计，那次扣减才是准确的而非估算。
      trashedCountByCwd: (() => {
        const acc = {};
        for (const item of store.items) {
          const cwd = account.describe(String(item.sessionId), item.cwd).workspacePath;
          if (!cwd) continue;
          acc[cwd] = (acc[cwd] || 0) + 1;
        }
        return acc;
      })(),
      purgedSessionIds: activeTombstones,
      lineage,
      // v3.6.2：还有预热/退避重试在途 → client 缩短轮询节拍，预热一完成就把
      // 补齐的标题送回（含面板自动刷新）。无预热 API 时恒 false，绝不假忙。
      warmPending: warmPendingNow(),
      // T1：空白精判后台队列是否还有活。无精判能力（旧 runtime 无 inspect 通道）
      // 时恒 false——永久 busy 会让 client 疯轮询，这是唯一现实的假忙陷阱。
      refinePending: refinePendingNow()
    };
    try {
      const noticeRows = await moveNotices.list();
      if (noticeRows.length) payload.moveNotices = noticeRows;
    } catch (e) {
    }
    assertCurrent(key);
    return { payload, key };
  }
  const emptyScanCache = /* @__PURE__ */ new Map();
  const REFINE_CHUNK = 2;
  const refineQueue = /* @__PURE__ */ new Map();
  let refineRunning = false;
  let refineKickTimer = null;
  function refineCapable() {
    return !!persistence && typeof persistence.inspectSession === "function";
  }
  function refinePendingNow() {
    return !!(refineRunning || refineQueue.size);
  }
  function scheduleRefine() {
    if (refineKickTimer || refineRunning || !refineQueue.size) return;
    refineKickTimer = setTimeout(() => {
      refineKickTimer = null;
      runRefine();
    }, 25);
    if (typeof refineKickTimer.unref === "function") refineKickTimer.unref();
  }
  function enqueueRefine(items, scope) {
    if (!items || !items.length || !refineCapable()) return;
    for (const { id, sizeBytes } of items) {
      if (emptyScanCache.has(id) && emptyScanCache.get(id).sizeBytes === sizeBytes) continue;
      refineQueue.set(id, { sizeBytes, scope });
    }
    scheduleRefine();
  }
  async function runRefine() {
    if (refineRunning) return;
    refineRunning = true;
    try {
      while (refineQueue.size) {
        const batch = [...refineQueue.entries()].slice(0, REFINE_CHUNK);
        for (const [id] of batch) refineQueue.delete(id);
        const persistBatch = {};
        for (const [id, desc] of batch) {
          try {
            assertCurrent(desc.scope);
            const events = [];
            await persistence.inspectSession(id, { onEvents: (b) => {
              for (const ev of b || []) {
                if (events.length >= 64) break;
                if (!ev) {
                  events.push(void 0);
                  continue;
                }
                if (ev.type !== "agent/inbox/spliced") {
                  events.push({ type: ev.type });
                  continue;
                }
                const data = ev.data && typeof ev.data === "object" ? ev.data : null;
                events.push({
                  type: ev.type,
                  data: data ? {
                    removedCount: data.removedCount,
                    inserted: Array.isArray(data.inserted) ? data.inserted.map((m) => ({ source: m && typeof m === "object" ? m.source : null })) : null
                  } : null
                });
              }
            } });
            assertCurrent(desc.scope);
            const isEmpty = isEmptyEventTypes(events);
            emptyScanCache.set(id, { sizeBytes: desc.sizeBytes, empty: isEmpty });
            persistBatch[id] = { empty: isEmpty ? 1 : 0, fingerprint: `sz:${desc.sizeBytes}`, updatedAt: Date.now() };
          } catch (e) {
            try {
              assertCurrent(desc.scope);
              emptyScanCache.set(id, { sizeBytes: desc.sizeBytes, empty: false });
            } catch {
            }
          }
        }
        for (const [id, desc] of batch) {
          try {
            assertCurrent(desc.scope);
          } catch {
            delete persistBatch[id];
          }
        }
        if (Object.keys(persistBatch).length) {
          try {
            await emptyIndex.merge(persistBatch);
          } catch (e) {
          }
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      refineRunning = false;
      if (refineQueue.size) scheduleRefine();
    }
  }
  async function buildDetails(sid, signal) {
    const sessions = ctx.get("sessions");
    const live = sessions && sessions.get(sid);
    let meta = null;
    let lastTime = 0;
    const fileSet = /* @__PURE__ */ new Map();
    const stats = {
      turns: 0,
      steps: 0,
      userMessages: 0,
      assistantMessages: 0,
      toolCalls: 0,
      attachments: 0,
      toolCounts: {},
      fetches: []
    };
    const turnSeen = /* @__PURE__ */ new Set();
    const stepSeen = /* @__PURE__ */ new Set();
    const absorb = (ev) => {
      if (ev && typeof ev.time === "number" && ev.time > lastTime) lastTime = ev.time;
      const d = ev && ev.data && typeof ev.data === "object" ? ev.data : {};
      const type = ev && ev.type;
      switch (type) {
        case "turn/start":
          if (typeof d.turn === "number") turnSeen.add(d.turn);
          break;
        case "step/start":
          if (typeof d.step === "number") stepSeen.add(d.step);
          break;
        case "user/message":
          stats.userMessages++;
          if (Array.isArray(d.content)) {
            for (const b of d.content) if (b && b.type === "image") stats.attachments++;
          }
          break;
        case "assistant/message":
          stats.assistantMessages++;
          break;
        case "tool/call": {
          stats.toolCalls++;
          const tn = typeof d.name === "string" && d.name ? d.name : "tool";
          stats.toolCounts[tn] = (stats.toolCounts[tn] || 0) + 1;
          if (FETCH_TOOL_RE.test(tn)) {
            let query;
            try {
              const a = typeof d.arguments === "string" ? JSON.parse(d.arguments) : d.arguments;
              query = typeof a?.query === "string" ? a.query : typeof a?.url === "string" ? a.url : typeof a?.q === "string" ? a.q : void 0;
            } catch (e) {
              query = void 0;
            }
            stats.fetches.push({ tool: tn, ...query && query !== "" ? { query } : {} });
          }
          if (tn === "write" || tn === "edit") {
            let argsJ;
            try {
              argsJ = typeof d.arguments === "string" ? JSON.parse(d.arguments) : d.arguments;
            } catch (e) {
              break;
            }
            const fp = argsJ && typeof argsJ.file_path === "string" && argsJ.file_path ? argsJ.file_path : void 0;
            if (fp !== void 0 && !fileSet.has(fp)) fileSet.set(fp, tn);
          }
          break;
        }
      }
    };
    if (live !== void 0) {
      meta = live && live.header || null;
      try {
        (Array.isArray(live.events) ? [...live.events] : []).forEach(absorb);
      } catch (e) {
      }
    } else {
      const summary = await persistence.inspectSession(sid, { signal, onEvents: (batch) => {
        for (const ev of batch) absorb(ev);
      } });
      if (!summary || !summary.meta) throw new Error("\u627E\u4E0D\u5230\u8BE5\u4F1A\u8BDD\u7684\u8BB0\u5F55\uFF08\u4F1A\u8BDD\u4E0D\u5B58\u5728\uFF09");
      meta = summary.meta;
    }
    stats.turns = turnSeen.size;
    stats.steps = stepSeen.size;
    let sizeBytes = null;
    if (live === void 0) {
      try {
        const stat6 = await persistence.statSession(sid);
        if (stat6 && Number.isFinite(stat6.sizeBytes)) sizeBytes = stat6.sizeBytes;
      } catch (e) {
      }
    }
    if (sizeBytes === null) {
      try {
        const loc = persistence.locate(meta);
        if (loc && typeof loc.path === "string" && loc.path) {
          const st = await stat5(loc.path);
          if (st && typeof st.size === "number") sizeBytes = st.size;
        }
      } catch (e) {
        sizeBytes = null;
      }
    }
    if (stats.fetches.length > MAX_FETCHES) stats.fetches = stats.fetches.slice(0, MAX_FETCHES);
    const fileEntries = [...fileSet.entries()].slice(0, MAX_FILES * 2);
    const exists = await Promise.all(fileEntries.map(([p]) => stat5(p).then(() => true).catch(() => false)));
    const files = fileEntries.filter((_, i) => exists[i]).map(([path, tool]) => ({ path, tool })).slice(0, MAX_FILES);
    const lineage = {
      parentSessionId: meta && typeof meta.parentSession === "string" ? meta.parentSession : null,
      children: [],
      subagents: []
    };
    const childrenSet = /* @__PURE__ */ new Set();
    const subagentSet = /* @__PURE__ */ new Set();
    try {
      if (typeof sp.list === "function") {
        for (const entry of await persistence.listEntries()) {
          const h = entry.header;
          if (String(h.parentSession) !== String(sid)) continue;
          if (h.origin === "subagent") subagentSet.add(h.id);
          else childrenSet.add(h.id);
        }
      }
    } catch (e) {
    }
    if (sessions) {
      try {
        sessions.list().forEach((s) => {
          if (String(s.header.parentSession) !== String(sid)) return;
          if (s.header.origin === "subagent") subagentSet.add(s.id);
          else childrenSet.add(s.id);
        });
      } catch (e) {
      }
    }
    lineage.children = [...childrenSet];
    lineage.subagents = [...subagentSet];
    return {
      sessionId: sid,
      sizeBytes,
      createdAt: meta && typeof meta.createdAt === "number" ? meta.createdAt : null,
      updatedAt: Math.max(lastTime || 0, meta && typeof meta.createdAt === "number" ? meta.createdAt : 0) || null,
      files,
      stats,
      lineage
    };
  }
  ctx.effect(() => {
    const disposers = [];
    if (typeof ctx.on === "function") disposers.push(ctx.on("session/event", (session, event) => {
      if (event && event.type === "session/title" && event.data && typeof event.data.title === "string") {
        authorityTitleCache.set(String(session.id), event.data.title);
      }
    }));
    let clientMenuProbe = null;
    let clientUiProbe = null;
    const uiProbeNumber = (probe, key) => {
      const v = probe[key];
      return typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e6 ? Math.round(v) : null;
    };
    const uiProbeText = (probe, key) => typeof probe[key] === "string" ? probe[key].slice(0, 40) : null;
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/capabilities",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const mode = body && typeof body.menuMode === "string" ? body.menuMode : null;
          if (mode) clientMenuProbe = { mode, at: Date.now() };
          const probe = body && body.uiProbe && typeof body.uiProbe === "object" ? body.uiProbe : null;
          if (probe) {
            clientUiProbe = {
              navSection: uiProbeNumber(probe, "navSection"),
              navIcons: uiProbeNumber(probe, "navIcons"),
              navOwn: uiProbeNumber(probe, "navOwn"),
              navFallback: uiProbeNumber(probe, "navFallback"),
              navIconRenders: uiProbeNumber(probe, "navIconRenders"),
              sessionRows: uiProbeNumber(probe, "sessionRows"),
              workspaceRows: uiProbeNumber(probe, "workspaceRows"),
              overflowRows: uiProbeNumber(probe, "overflowRows"),
              stateDots: uiProbeNumber(probe, "stateDots"),
              tokenBgLayer2: uiProbeText(probe, "tokenBgLayer2"),
              tokenWarn: uiProbeText(probe, "tokenWarn"),
              at: Date.now()
            };
          }
        } catch (e) {
        }
        json(res, { ...capabilities, buildStamp: BUILD_STAMP, clientMenu: clientMenuProbe, clientUi: clientUiProbe });
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/active-session",
      handler: async (req, res) => {
        const body = await readJsonBody(req);
        const clientId = body && typeof body.clientId === "string" ? body.clientId : "default";
        const sid = body && typeof body.sessionId === "string" && body.sessionId ? body.sessionId : null;
        const accepted = activeTracker.report(clientId, sid);
        json(res, {
          ok: accepted,
          activeSessionIds: [...activeTracker.activeIds()]
        });
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/list",
      handler: async (req, res) => {
        try {
          const { items } = await allSessionItemsDetailed({ onlyArchived: true });
          for (const item of items) delete item.archived;
          json(res, { items });
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, 500);
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/restore",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const sid = body && typeof body.sessionId === "string" ? body.sessionId : null;
          if (!sid) return json(res, { ok: false, error: "missing sessionId" }, 400);
          json(res, await restoreOne(sid));
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/restore-many",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const ids = parseIds(body);
          if (!ids || ids.length === 0) return json(res, { ok: false, error: "missing sessionIds" }, 400);
          const results = [];
          for (const sid of ids) {
            try {
              results.push({ sessionId: sid, ok: true, ...await restoreOne(sid) });
            } catch (e) {
              results.push({ sessionId: sid, ok: false, code: e && e.code, error: String(e && e.message || e) });
            }
          }
          json(res, { ok: true, restored: results.filter((r) => r.ok).length, results });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/delete",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const sid = body && typeof body.sessionId === "string" ? body.sessionId : null;
          if (!sid) return json(res, { ok: false, error: "missing sessionId" }, 400);
          const out = await deleteWithSubagents(sid, { cascade: body.cascadeSubagents !== false });
          metaCache.invalidate(sid);
          json(res, out);
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/delete-many",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const ids = parseIds(body);
          if (!ids || ids.length === 0) return json(res, { ok: false, error: "missing sessionIds" }, 400);
          const results = [];
          let cascadeEntries = null;
          try {
            cascadeEntries = await persistence.listEntries();
          } catch (e) {
            cascadeEntries = null;
          }
          const cascade = body.cascadeSubagents !== false;
          const done = /* @__PURE__ */ new Set();
          for (const sid of ids) {
            try {
              if (done.has(sid)) {
                results.push({ sessionId: sid, ok: true, trashed: true, cascaded: 0 });
                continue;
              }
              const out = cascade && cascadeEntries ? await deleteWithSubagents(sid, { cascade: true, entries: cascadeEntries }) : await deleteOne(sid, { entries: cascadeEntries });
              done.add(sid);
              if (Array.isArray(out.cascadedIds)) for (const k of out.cascadedIds) done.add(k);
              results.push({ sessionId: sid, ok: true, ...out });
              metaCache.invalidate(sid);
            } catch (e) {
              results.push({ sessionId: sid, ok: false, error: String(e && e.message || e) });
            }
          }
          json(res, { ok: true, deleted: results.filter((r) => r.ok).length, cascaded: results.reduce((n, r) => n + (Number(r.cascaded) || 0), 0), results });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/trash/list",
      handler: async (req, res) => {
        try {
          await cleanupExpiredTrash();
          const account = workspaceAccount(w);
          const list = (await readTrash()).map((item) => {
            const scope = account.describe(String(item.sessionId), item.cwd);
            return { ...item, ...scope, cwd: scope.workspacePath };
          });
          list.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
          const store = await readTrashStore();
          json(res, { schemaVersion: store.schemaVersion, settings: store.settings, purgedSessionIds: store.purgedSessionIds, items: list });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/trash/settings",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const settings = body && Object.prototype.hasOwnProperty.call(body, "retentionDays") ? await trashSettings({ retentionDays: body.retentionDays }) : await trashSettings();
          json(res, { ok: true, settings });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/trash/verify",
      handler: async (req, res) => {
        try {
          const items = await readTrash();
          const results = await Promise.all(items.map(async (item) => {
            if (typeof item.originalPath !== "string" || !item.originalPath) {
              return { sessionId: item.sessionId, status: "unverified", originalPath: null };
            }
            const exists = await stat5(item.originalPath).then(() => true).catch(() => false);
            return { sessionId: item.sessionId, status: exists ? "ok" : "missing", originalPath: item.originalPath };
          }));
          json(res, {
            ok: true,
            healthy: results.filter((r) => r.status === "ok").length,
            missing: results.filter((r) => r.status === "missing").length,
            unverified: results.filter((r) => r.status === "unverified").length,
            results
          });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/trash/restore",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const sid = body && typeof body.sessionId === "string" ? body.sessionId : null;
          if (!sid) return json(res, { ok: false, error: "missing sessionId" }, 400);
          const out = await restoreFromTrash(sid);
          metaCache.invalidate(sid);
          const cascaded = await cascadeTrashChildren(sid, (kid) => restoreFromTrash(kid));
          json(res, { ...out, cascaded: cascaded.filter((r) => r.ok).length, cascadedResults: cascaded.length ? cascaded : void 0 });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/trash/purge",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const sid = body && typeof body.sessionId === "string" ? body.sessionId : null;
          if (!sid) return json(res, { ok: false, error: "missing sessionId" }, 400);
          const out = await purgeFromTrash(sid);
          metaCache.invalidate(sid);
          try {
            await titleIndex.remove([sid]);
          } catch (e) {
          }
          try {
            await emptyIndex.remove([sid]);
          } catch (e) {
          }
          const cascaded = await cascadeTrashChildren(sid, async (kid) => {
            const r = await purgeFromTrash(kid);
            try {
              await titleIndex.remove([kid]);
            } catch (e) {
            }
            try {
              await emptyIndex.remove([kid]);
            } catch (e) {
            }
            return r;
          });
          json(res, { ...out, cascaded: cascaded.filter((r) => r.ok).length });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/trash/purge-many",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const ids = parseIds(body);
          if (!ids || ids.length === 0) return json(res, { ok: false, error: "missing sessionIds" }, 400);
          const results = [];
          for (const sid of ids) {
            try {
              results.push({ sessionId: sid, ok: true, ...await purgeFromTrash(sid) });
              metaCache.invalidate(sid);
              await titleIndex.remove([sid]).catch(() => {
              });
              await emptyIndex.remove([sid]).catch(() => {
              });
              await cascadeTrashChildren(sid, async (kid) => {
                const r = await purgeFromTrash(kid);
                try {
                  await titleIndex.remove([kid]);
                } catch (e) {
                }
                try {
                  await emptyIndex.remove([kid]);
                } catch (e) {
                }
                return r;
              });
            } catch (e) {
              results.push({ sessionId: sid, ok: false, error: String(e && e.message || e) });
            }
          }
          json(res, { ok: true, purged: results.filter((r) => r.ok).length, results });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/sessions",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const { items, directoryComplete, key } = await allSessionItemsDetailed({ usage: true, includeArchived: body?.includeArchived === true });
          if (key !== void 0) assertCurrent(key);
          json(res, { items, directoryComplete, warmPending: warmPendingNow() });
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, 500);
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/menu-state",
      handler: async (req, res) => {
        try {
          const sessionId = requireSessionId((await readJsonBody(req))?.sessionId);
          const starred = await stars.has(sessionId);
          const workspaces = w.list();
          const workspacePath = workspaces.find((ws) => ws.sessionIds?.includes(sessionId))?.path || null;
          json(res, {
            sessionId,
            starred,
            workspacePath,
            workspaces: workspaces.map(({ id: workspaceId, title, path }) => ({ workspaceId, title, path }))
          });
        } catch (e) {
          json(res, { error: e.message }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/star/set",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const starred = !!(body && body.starred);
          let ids = parseIds(body);
          if ((!ids || ids.length === 0) && body && typeof body.sessionId === "string") {
            ids = isSafeSessionId3(body.sessionId) ? [body.sessionId] : null;
          }
          if (!ids || ids.length === 0) return json(res, { ok: false, code: "DSM_STAR_SESSION_INVALID", error: "missing sessionId" }, 400);
          const starredSessionIds = await stars.setStarred(ids, starred);
          json(res, { ok: true, starredSessionIds });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/tags/list",
      handler: async (req, res) => {
        try {
          const { tags: tagList, assignments } = await tags.list();
          json(res, { ok: true, tags: tagList, assignments });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/tags/create",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const tag = await tags.create(body && body.name);
          json(res, { ok: true, tag });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/tags/rename",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          await tags.rename(body && body.id, body && body.name);
          json(res, { ok: true });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/tags/merge",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          await tags.merge(body && body.fromId, body && body.toId);
          json(res, { ok: true });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/tags/delete",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          await tags.removeTag(body && body.id);
          json(res, { ok: true });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/tags/set",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const sid = body && body.sessionId;
          if (!isSafeSessionId3(sid)) {
            return json(res, { ok: false, code: "DSM_TAG_SESSION_INVALID", error: "missing/invalid sessionId" }, 400);
          }
          const assignments = await tags.setTags(sid, body && body.tagIds);
          json(res, { ok: true, assignments });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/filters/list",
      handler: async (req, res) => {
        try {
          json(res, { ok: true, items: await savedFilters.list() });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/filters/save",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const item = await savedFilters.save(body && body.name, body && body.filters);
          json(res, { ok: true, item });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/filters/delete",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const ids = body && Array.isArray(body.ids) ? body.ids : null;
          if (!ids || ids.length === 0) return json(res, { ok: false, code: "DSM_FILTER_IDS_INVALID", error: "missing ids" }, 400);
          const removed = await savedFilters.remove(ids);
          json(res, { ok: true, removed });
        } catch (e) {
          json(res, { ok: false, code: e && e.code, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    const exportLimiter = createLimiter(2);
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/export-md",
      handler: async (req, res) => {
        try {
          const url = new URL(req.url, "http://localhost");
          const sid = url.searchParams.get("sessionId");
          requireSessionId(sid);
          const ac = new AbortController();
          res.on("close", () => {
            if (!res.writableEnded) ac.abort();
          });
          const md = await exportLimiter(async () => {
            const builder = createSessionMarkdownBuilder({ id: sid });
            const summary = await persistence.inspectSession(sid, {
              signal: ac.signal,
              onEvents: (batch) => builder.addEvents(batch)
            });
            if (!summary || !summary.meta) {
              const error = new Error("\u65E0\u6CD5\u8BFB\u53D6\u8BE5\u4F1A\u8BDD\u7684\u65E5\u5FD7");
              error.status = 404;
              throw error;
            }
            return builder.finish({ ...summary.meta, id: sid });
          });
          res.writeHead(200, {
            "content-type": "text/markdown; charset=utf-8",
            "content-disposition": `attachment; filename="dsh-session-${sid}.md"`,
            "cache-control": "no-store"
          });
          res.end(md);
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/sidebar-state",
      handler: async (req, res) => {
        try {
          const { payload, key } = await sidebarAuthority();
          assertCurrent(key);
          json(res, payload);
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/lineage-tree",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const rootId = body && typeof body.sessionId === "string" ? body.sessionId : "";
          if (!rootId || !isSafeSessionId3(rootId)) return json(res, { error: "missing sessionId" }, 400);
          const headerById = /* @__PURE__ */ new Map();
          const sizeById = /* @__PURE__ */ new Map();
          const trashedIds = /* @__PURE__ */ new Set();
          let purgedIds = [];
          const persistedIds = /* @__PURE__ */ new Set();
          try {
            const store = await readTrashStore();
            for (const item of store.items) trashedIds.add(String(item.sessionId));
            purgedIds = store.purgedSessionIds.map(String);
          } catch (e) {
          }
          const addHeader = (h, sizeBytes) => {
            if (!h || h.id == null) return;
            const id = String(h.id);
            if (headerById.has(id) || trashedIds.has(id)) return;
            headerById.set(id, {
              parentSession: h.parentSession != null ? String(h.parentSession) : null,
              subagent: h.origin === "subagent",
              delegationDepth: Number.isFinite(h.delegationDepth) ? h.delegationDepth : null,
              createdAt: typeof h.createdAt === "number" ? h.createdAt : null
            });
            if (Number.isFinite(sizeBytes)) sizeById.set(id, sizeBytes);
          };
          const lineageStats = /* @__PURE__ */ new Map();
          const lineageHeaders = /* @__PURE__ */ new Map();
          const snapshot = await directory();
          assertCurrent(snapshot.key);
          {
            for (const entry of snapshot.entries) {
              addHeader(entry.header, entry.sizeBytes);
              const eid = entry && entry.id != null ? String(entry.id) : null;
              if (eid) {
                lineageHeaders.set(eid, { header: entry && entry.header || null });
                if (entry && typeof entry.revision === "string" && entry.revision) {
                  lineageStats.set(eid, Number.isFinite(entry.sizeBytes) ? { revision: entry.revision, sizeBytes: Number(entry.sizeBytes) } : { revision: entry.revision });
                }
              }
              if (entry && entry.id != null) persistedIds.add(String(entry.id));
            }
          }
          const liveIds = new Set(snapshot.entries.filter((e) => e.live || snapshot.live?.get?.(e.id)).map((e) => e.id));
          if (!headerById.has(rootId)) return json(res, { error: "Session is not in the visible directory" }, 404);
          for (const id of purgedIds) {
            if (!persistedIds.has(id)) headerById.delete(id);
          }
          const kidsOf = /* @__PURE__ */ new Map();
          for (const [id, h] of headerById) {
            if (!h.subagent || !h.parentSession) continue;
            if (!kidsOf.has(h.parentSession)) kidsOf.set(h.parentSession, []);
            kidsOf.get(h.parentSession).push(id);
          }
          const MAX_NODES = 500;
          let nodeCount = 0;
          const build = (id, depth, visited) => {
            nodeCount++;
            const h = headerById.get(id) || {};
            const childVisited = new Set(visited);
            childVisited.add(id);
            const kidIds = nodeCount >= MAX_NODES ? [] : (kidsOf.get(id) || []).filter((k) => !childVisited.has(k));
            return {
              sessionId: id,
              parentSession: h.parentSession || null,
              delegationDepth: h.delegationDepth,
              depth,
              createdAt: h.createdAt || null,
              sizeBytes: sizeById.has(id) ? sizeById.get(id) : null,
              live: liveIds.has(id),
              title: null,
              children: kidIds.map((k) => build(k, depth + 1, childVisited))
            };
          };
          const nodes = (kidsOf.get(rootId) || []).map((k) => build(k, 1, /* @__PURE__ */ new Set([rootId])));
          const allIds = [rootId];
          const walk = (n) => {
            allIds.push(n.sessionId);
            n.children.forEach(walk);
          };
          nodes.forEach(walk);
          assertCurrent(snapshot.key);
          const lineageIds = allIds.map(String);
          const { cached: lineageCached, missing: lineageMissing } = metaCache.partition(lineageIds, lineageStats);
          const lineagePersisted = await hydrateFromPersist(lineageMissing, lineageStats);
          assertCurrent(snapshot.key);
          for (const [id, meta] of lineagePersisted) metaCache.set(id, lineageStats.get(id), meta);
          const lineageRest = lineageMissing.filter((id) => !lineagePersisted.has(id));
          assertCurrent(snapshot.key);
          if (lineageRest.length) enqueueWarm(lineageRest, lineageStats, lineageHeaders, snapshot.key);
          const truncateTitle = (t) => t ? t.length > MAX_TITLE ? t.slice(0, MAX_TITLE) + "\u2026" : t : null;
          const titleOf = (id) => {
            const key = String(id);
            const m = lineageCached.get(key) || lineagePersisted.get(key);
            return truncateTitle(m && m.title || authorityTitleCache.get(key) || null);
          };
          const fill = (n) => {
            n.title = titleOf(n.sessionId);
            n.children.forEach(fill);
          };
          nodes.forEach(fill);
          assertCurrent(snapshot.key);
          json(res, { parent: { sessionId: rootId, title: titleOf(rootId) }, nodes });
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/workspaces",
      handler: async (req, res) => {
        try {
          json(res, { items: await listWorkspaces() });
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, 500);
        }
      }
    }));
    for (const path of ["/archived-sessions/move", "/archived-sessions/move-many"]) {
      disposers.push(ctx.webServer.register({
        kind: "exact",
        path,
        handler: (_req, res) => json(res, {
          ok: false,
          code: "DSM_CAPABILITY_UNAVAILABLE",
          error: capabilities.actions.move.reason
        }, 409)
      }));
    }
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/pending-moves",
      handler: async (req, res) => {
        try {
          const items = await pendingMoves.list();
          json(res, { items });
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/pending-moves/cancel",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const removed = await pendingMoves.cancel(body);
          json(res, { ok: true, removed });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/pending-moves/notices/ack",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const ids = body && Array.isArray(body.ids) ? body.ids : null;
          if (!ids || !ids.length) return json(res, { ok: false, error: "missing ids" }, 400);
          const removed = await moveNotices.ack(ids);
          json(res, { ok: true, removed });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/archive",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const sid = body && typeof body.sessionId === "string" ? body.sessionId : null;
          if (!sid) return json(res, { ok: false, error: "missing sessionId" }, 400);
          json(res, { sessionId: sid, ...await archiveOne(sid) });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, 500);
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/archive-many",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const ids = parseIds(body);
          if (!ids || ids.length === 0) return json(res, { ok: false, error: "missing sessionIds" }, 400);
          const results = [];
          for (const sid of ids) {
            try {
              results.push({ sessionId: sid, ok: true, ...await archiveOne(sid) });
            } catch (e) {
              results.push({ sessionId: sid, ok: false, error: String(e && e.message || e) });
            }
          }
          json(res, { ok: true, archived: results.filter((r) => r.ok).length, results });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, 500);
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/details",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const sid = body && typeof body.sessionId === "string" ? body.sessionId : null;
          if (!sid) return json(res, { ok: false, error: "missing sessionId" }, 400);
          const ac = new AbortController();
          res.on("close", () => {
            if (!res.writableEnded) ac.abort();
          });
          json(res, await buildDetails(sid, ac.signal));
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, e && e.status ? e.status : 500);
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/storage",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const { payload, key } = await buildStorage({ topN: body && body.topN });
          assertCurrent(key);
          json(res, payload);
        } catch (e) {
          json(res, { error: String(e && e.message || e) }, 500);
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/auto-archive/settings",
      handler: async (req, res) => {
        try {
          const body = await readJsonBody(req);
          const patch = {};
          if (body && Object.prototype.hasOwnProperty.call(body, "inactiveDays")) patch.inactiveDays = body.inactiveDays;
          if (body && Object.prototype.hasOwnProperty.call(body, "skipStarred")) patch.skipStarred = body.skipStarred;
          const isPatch = Object.keys(patch).length > 0;
          const settings = isPatch ? await autoArchive.update(patch) : (await autoArchive.read()).settings;
          let sweep;
          if (isPatch) {
            sweep = await autoArchiveSweep();
          } else {
            void autoArchiveSweep().catch(() => {
            });
            sweep = { triggered: true };
          }
          const store = await autoArchive.read();
          json(res, {
            ok: true,
            settings,
            lastRunAt: store.lastRunAt,
            lastArchivedCount: store.lastArchivedCount,
            sweep
          });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, errorStatus(e));
        }
      }
    }));
    disposers.push(ctx.webServer.register({
      kind: "exact",
      path: "/archived-sessions/auto-archive/run",
      handler: async (req, res) => {
        try {
          const sweep = await autoArchiveSweep({ force: true });
          const store = await autoArchive.read();
          json(res, { ok: true, ...sweep, settings: store.settings, lastRunAt: store.lastRunAt, lastArchivedCount: store.lastArchivedCount });
        } catch (e) {
          json(res, { ok: false, error: String(e && e.message || e) }, 500);
        }
      }
    }));
    return () => {
      for (const d of disposers) d();
    };
  }, "dsh-sessions-manager: routes");
}
export {
  apply,
  inject,
  name
};
//# sourceMappingURL=index.js.map
