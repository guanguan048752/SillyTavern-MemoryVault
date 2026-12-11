/**
 * 记忆库 MemoryVault — 独立的剧情记忆扩展
 *
 * 只做一件事：把聊天里的「人、关系、剧情线」抽出来存成结构化记忆，
 * 再压缩成一段提示词注入正文，让 AI 记得住。
 *
 * 数据存在 chat_metadata.extensions['memory-vault'].store，
 * 与小白X 无关，但可以一键导出成小白X 的 storySummary 格式。
 */

import { getContext } from '../../../extensions.js';

const MODULE = 'MemoryVault';
const EXT_ID = 'memory-vault';
const PROMPT_KEY = 'memory-vault-inject';
const VERSION = '0.1.0';
const MAX_CHARS_DEFAULT = 1200;

const DEFAULT_SETTINGS = {
    inject: true,
    depth: 2,
    maxChars: MAX_CHARS_DEFAULT,
    injectRole: 'system',
    autoSummary: false,
    autoEvery: 30,
    range: 40,
    keepEvents: 60,
    showLauncher: true,
    mirrorLWB: false,
};

/* ---------------- 小工具 ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

function uid(prefix = 'id') {
    return prefix + '_' + Math.random().toString(36).slice(2, 10);
}

function nfkc(value) {
    return String(value == null ? '' : value).normalize('NFKC').trim();
}

function nameKey(value) {
    return nfkc(value).toLowerCase().replace(/[\s·・.。,，、"'“”‘’()（）[\]【】]/g, '');
}

function clip(text, limit) {
    const s = String(text == null ? '' : text);
    return s.length > limit ? s.slice(0, limit) + '…' : s;
}

function ctx() {
    try {
        return getContext() || {};
    } catch (error) {
        console.warn('[' + MODULE + '] 取不到酒馆上下文', error);
        return {};
    }
}

function chatMeta() {
    const c = ctx();
    return c.chatMetadata || {};
}

function chat() {
    const c = ctx();
    return Array.isArray(c.chat) ? c.chat : [];
}

function userName() {
    return nfkc(ctx().name1 || '我');
}

function charName() {
    return nfkc(ctx().name2 || '');
}

function toast(text, tone) {
    const box = $('#mv-toast');
    if (!box) return;
    box.textContent = text;
    box.dataset.tone = tone || 'info';
    box.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { box.hidden = true; }, 3200);
}

/* ---------------- 设置 ---------------- */

function settings() {
    const c = ctx();
    const bag = c.extensionSettings || (window.extension_settings = window.extension_settings || {});
    const s = bag[EXT_ID] || (bag[EXT_ID] = {});
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (s[key] === undefined) s[key] = DEFAULT_SETTINGS[key];
    }
    s.depth = Math.max(0, Math.min(20, Number(s.depth) || 0));
    s.maxChars = Math.max(200, Math.min(4000, Number(s.maxChars) || MAX_CHARS_DEFAULT));
    s.autoEvery = Math.max(5, Math.min(200, Number(s.autoEvery) || 30));
    s.range = Math.max(6, Math.min(200, Number(s.range) || 40));
    return s;
}

function saveSettings() {
    const c = ctx();
    if (typeof c.saveSettingsDebounced === 'function') c.saveSettingsDebounced();
    if (typeof window.saveSettingsDebounced === 'function') window.saveSettingsDebounced();
}

/* ---------------- 存储 ---------------- */

function emptyStore() {
    return {
        version: 1,
        characters: [],
        arcs: [],
        facts: [],
        events: [],
        stats: { lastAt: 0, lastMessage: 0, count: 0 },
    };
}

function root() {
    const meta = chatMeta();
    if (!meta) return null;
    meta.extensions = meta.extensions || {};
    const bag = meta.extensions[EXT_ID] || (meta.extensions[EXT_ID] = {});
    bag.store = normalizeStore(bag.store);
    return bag;
}

function store() {
    const bag = root();
    if (!bag) return emptyStore();
    return bag.store;
}

function saveStore() {
    const c = ctx();
    if (typeof c.saveMetadataDebounced === 'function') c.saveMetadataDebounced();
    else if (typeof window.saveMetadataDebounced === 'function') window.saveMetadataDebounced();
}

function normalizeStore(raw) {
    const base = emptyStore();
    if (!raw || typeof raw !== 'object') return base;
    const out = base;

    const chars = Array.isArray(raw.characters) ? raw.characters : [];
    for (const item of chars) {
        if (!item || typeof item !== 'object') continue;
        const name = nfkc(item.name);
        if (!name) continue;
        out.characters.push({
            name,
            aliases: Array.isArray(item.aliases) ? item.aliases.map(nfkc).filter(Boolean) : [],
            profile: String(item.profile || '').trim(),
            tag: item.tag === 'side' ? 'side' : 'main',
            updatedAt: Number(item.updatedAt) || 0,
        });
    }

    const arcs = Array.isArray(raw.arcs) ? raw.arcs : [];
    for (const item of arcs) {
        if (!item || typeof item !== 'object') continue;
        const name = nfkc(item.name);
        if (!name) continue;
        out.arcs.push({
            name,
            trajectory: String(item.trajectory || '').trim(),
            moments: Array.isArray(item.moments) ? item.moments.map(nfkc).filter(Boolean) : [],
        });
    }

    const facts = Array.isArray(raw.facts) ? raw.facts : [];
    for (const item of facts) {
        if (!item || typeof item !== 'object') continue;
        const s = nfkc(item.s);
        const p = nfkc(item.p);
        const o = nfkc(item.o);
        if (!s || !p || !o) continue;
        out.facts.push({ s, p, o, trend: String(item.trend || '').trim(), since: String(item.since || '').trim() });
    }

    const events = Array.isArray(raw.events) ? raw.events : [];
    for (const item of events) {
        if (!item || typeof item !== 'object') continue;
        const text = nfkc(item.text);
        if (!text) continue;
        out.events.push({
            id: item.id || uid('ev'),
            text,
            participants: Array.isArray(item.participants) ? item.participants.map(nfkc).filter(Boolean) : [],
            at: Number(item.at) || 0,
        });
    }

    const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
    out.stats = {
        lastAt: Number(stats.lastAt) || 0,
        lastMessage: Number(stats.lastMessage) || 0,
        count: Number(stats.count) || 0,
    };
    return out;
}

/* ---------------- 人物与事实的增删改 ---------------- */

function findCharacter(storeRef, name) {
    const key = nameKey(name);
    if (!key) return null;
    return storeRef.characters.find((item) => nameKey(item.name) === key
        || item.aliases.some((alias) => nameKey(alias) === key)) || null;
}

function upsertCharacter(storeRef, data) {
    const name = nfkc(data.name);
    if (!name) return null;
    const aliases = (Array.isArray(data.aliases) ? data.aliases : []).map(nfkc)
        .filter((alias) => alias && nameKey(alias) !== nameKey(name));
    let target = findCharacter(storeRef, name);
    if (target) {
        for (const alias of aliases) {
            if (!target.aliases.some((old) => nameKey(old) === nameKey(alias))) target.aliases.push(alias);
        }
        const profile = String(data.profile || '').trim();
        if (profile && profile.length >= target.profile.length) target.profile = profile;
        if (data.tag === 'side' || data.tag === 'main') target.tag = data.tag;
        target.updatedAt = Date.now();
    } else {
        target = {
            name,
            aliases,
            profile: String(data.profile || '').trim(),
            tag: data.tag === 'side' ? 'side' : 'main',
            updatedAt: Date.now(),
        };
        storeRef.characters.push(target);
    }
    return target;
}

function removeCharacter(storeRef, name) {
    const key = nameKey(name);
    storeRef.characters = storeRef.characters.filter((item) => nameKey(item.name) !== key);
}

function factKey(fact) {
    return nameKey(fact.s) + '|' + nameKey(fact.p) + '|' + nameKey(fact.o);
}

function upsertFact(storeRef, data) {
    const s = nfkc(data.s);
    const p = nfkc(data.p);
    const o = nfkc(data.o);
    if (!s || !p || !o) return null;
    const key = factKey({ s, p, o });
    const found = storeRef.facts.find((item) => factKey(item) === key);
    if (found) {
        if (data.trend) found.trend = String(data.trend).trim();
        if (data.since) found.since = String(data.since).trim();
        return found;
    }
    const fact = { s, p, o, trend: String(data.trend || '').trim(), since: String(data.since || '').trim() };
    storeRef.facts.push(fact);
    return fact;
}

function upsertArc(storeRef, data) {
    const name = nfkc(data.name);
    if (!name) return null;
    const key = nameKey(name);
    let target = storeRef.arcs.find((item) => nameKey(item.name) === key);
    if (!target) {
        target = { name, trajectory: '', moments: [] };
        storeRef.arcs.push(target);
    }
    const trajectory = String(data.trajectory || '').trim();
    if (trajectory) target.trajectory = trajectory;
    for (const moment of (Array.isArray(data.moments) ? data.moments : [])) {
        const text = nfkc(moment);
        if (text && !target.moments.includes(text)) target.moments.push(text);
    }
    if (target.moments.length > 12) target.moments = target.moments.slice(-12);
    return target;
}

function pushEvent(storeRef, data) {
    const text = nfkc(data.text);
    if (!text) return null;
    const exists = storeRef.events.some((item) => nameKey(item.text) === nameKey(text));
    if (exists) return null;
    const event = { id: uid('ev'), text, participants: (data.participants || []).map(nfkc).filter(Boolean), at: Date.now() };
    storeRef.events.push(event);
    const limit = Math.max(10, Number(settings().keepEvents) || 60);
    if (storeRef.events.length > limit) storeRef.events = storeRef.events.slice(-limit);
    return event;
}

/* ---------------- 提示词注入 ---------------- */

function buildMemoryText(maxChars) {
    const s = store();
    const parts = [];

    const chars = s.characters.filter((item) => item.name);
    if (chars.length) {
        const lines = chars.map((item) => {
            const alias = item.aliases.length ? '（' + item.aliases.join('、') + '）' : '';
            return '- ' + item.name + alias + (item.profile ? '：' + item.profile : '');
        });
        parts.push('人物：\n' + lines.join('\n'));
    }

    if (s.facts.length) {
        const lines = s.facts.slice(-40).map((item) => '- ' + item.s + ' | ' + item.p + ' | ' + item.o
            + (item.trend ? ' [' + item.trend + ']' : ''));
        parts.push('关系与事实：\n' + lines.join('\n'));
    }

    if (s.arcs.length) {
        const lines = s.arcs.slice(-12).map((item) => '- ' + item.name
            + (item.trajectory ? '：' + item.trajectory : ''));
        parts.push('剧情线：\n' + lines.join('\n'));
    }

    if (s.events.length) {
        const lines = s.events.slice(-8).map((item) => '- ' + item.text);
        parts.push('最近发生：\n' + lines.join('\n'));
    }

    if (!parts.length) return '';

    const budget = Math.max(200, Number(maxChars) || MAX_CHARS_DEFAULT);
    let text = '【记忆库·当前档案】\n' + parts.join('\n\n');
    while (text.length > budget && parts.length > 1) {
        parts.pop();
        text = '【记忆库·当前档案】\n' + parts.join('\n\n');
    }
    if (text.length > budget) text = clip(text, budget);
    return text + '\n（以上为已沉淀的记忆，续写时请与之保持一致，不要与其冲突。）';
}

function applyInjection() {
    const c = ctx();
    const s = settings();
    const set = c.setExtensionPrompt || window.setExtensionPrompt;
    if (typeof set !== 'function') return false;

    const types = c.extension_prompt_types || window.extension_prompt_types || { IN_CHAT: 1, IN_PROMPT: 0 };
    const roles = c.extension_prompt_roles || window.extension_prompt_roles || { SYSTEM: 0, USER: 1, ASSISTANT: 2 };
    const role = s.injectRole === 'user' ? roles.USER : (s.injectRole === 'assistant' ? roles.ASSISTANT : roles.SYSTEM);

    const text = s.inject ? buildMemoryText(s.maxChars) : '';
    try {
        set(PROMPT_KEY, text, types.IN_CHAT, Number(s.depth) || 0, false, role);
        return true;
    } catch (error) {
        console.warn('[' + MODULE + '] 注入失败', error);
        return false;
    }
}

/* ---------------- 从聊天里捞人（不吃模型） ---------------- */

const NOISE_NAMES = new Set(['我', '你', '他', '她', '它', '我们', '你们', '他们', '大家', '旁白', '系统', '未知', '某人', '众人']);

function speakerNames() {
    const bag = new Map();
    const messages = chat();
    for (const message of messages) {
        const text = String(message && message.message || '');
        if (!text) continue;
        const lines = text.split('\n');
        for (const line of lines) {
            const match = /^\s*([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z·]{0,11})\s*[：:]/.exec(line);
            if (!match) continue;
            const name = nfkc(match[1]);
            if (!name || name.length < 2 || NOISE_NAMES.has(name)) continue;
            bag.set(name, (bag.get(name) || 0) + 1);
        }
        const bracket = text.matchAll(/【([\u4e00-\u9fa5A-Za-z·]{2,12})】/g);
        for (const hit of bracket) {
            const name = nfkc(hit[1]);
            if (name && !NOISE_NAMES.has(name)) bag.set(name, (bag.get(name) || 0) + 1);
        }
    }
    if (charName()) bag.set(charName(), (bag.get(charName()) || 0) + 3);
    return Array.from(bag.entries())
        .filter(([name, count]) => count >= 2 || name === charName())
        .sort((a, b) => b[1] - a[1])
        .map(([name]) => name)
        .slice(0, 30);
}

function detectCharacters() {
    const s = store();
    const before = s.characters.length;
    const player = userName();
    let added = 0;
    for (const name of speakerNames()) {
        if (nameKey(name) === nameKey(player)) continue;
        if (findCharacter(s, name)) continue;
        upsertCharacter(s, { name, tag: name === charName() ? 'main' : 'side' });
        added += 1;
    }
    if (added) {
        saveStore();
        applyInjection();
        render();
    }
    toast(added ? '认出 ' + added + ' 个新名字（共 ' + s.characters.length + ' 人）' : '没有新面孔，现有 ' + before + ' 人');
    return added;
}

/* ---------------- 让模型整理记忆 ---------------- */

function transcript(messages) {
    return messages.map((message) => {
        const who = message.is_user ? userName() : nfkc(message.name || charName() || '旁白');
        const text = String(message.message || '').replace(/\n{3,}/g, '\n\n').trim();
        return who + '：' + clip(text, 1200);
    }).join('\n\n');
}

function summaryPrompt(messages) {
    const s = store();
    const known = s.characters.length
        ? s.characters.map((item) => item.name + (item.aliases.length ? '(' + item.aliases.join('/') + ')' : '')).join('、')
        : '（暂无）';
    const facts = s.facts.length
        ? s.facts.map((item) => item.s + ' | ' + item.p + ' | ' + item.o).join('\n')
        : '（暂无）';

    return [
        '你是剧情记忆整理员。读下面的对话，把值得长期记住的信息整理成 JSON。',
        '',
        '规则：',
        '1. 只写对话里出现或可以直接推断的内容，不要补设定、不要编造。',
        '2. 人物以姓名为准；称号、昵称写进 aliases。profile 控制在 80 字内，写身份、当前处境、与' + userName() + '的关系。',
        '3. facts 用三元组：主体 | 关系/属性 | 客体或取值，可选 trend（如「转为敌意」）。',
        '4. arcs 一条剧情线一个对象：name 简短，trajectory 一句话说明现在进行到哪，moments 放 2-3 个关键节点。',
        '5. 已有的记忆不要重复输出，只输出新增或有变化的部分。',
        '6. 只输出 JSON，不要解释、不要 Markdown 代码块。',
        '',
        '输出格式：',
        '{"characters":[{"name":"","aliases":[],"profile":"","tag":"main"}],"facts":[{"s":"","p":"","o":"","trend":""}],"arcs":[{"name":"","trajectory":"","moments":[""]}],"events":[{"text":"","participants":[""]}]}',
        '',
        '已有的人物：' + known,
        '已有的事实：',
        facts,
        '',
        '对话：',
        transcript(messages),
    ].join('\n');
}

function parseJsonLoose(text) {
    if (!text) return null;
    let raw = String(text).trim();
    raw = raw.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const tryParse = (value) => {
        try {
            const data = JSON.parse(value);
            return data && typeof data === 'object' ? data : null;
        } catch (error) {
            return null;
        }
    };
    const direct = tryParse(raw);
    if (direct) return direct;

    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
        const sliced = tryParse(raw.slice(start, end + 1));
        if (sliced) return sliced;
        const repaired = raw.slice(start, end + 1)
            .replace(/,\s*([}\]])/g, '$1')
            .replace(/[\u201c\u201d]/g, '"');
        const fixed = tryParse(repaired);
        if (fixed) return fixed;
    }
    return null;
}

function mergeSummary(data) {
    if (!data || typeof data !== 'object') return { characters: 0, facts: 0, arcs: 0, events: 0 };
    const s = store();
    const stat = { characters: 0, facts: 0, arcs: 0, events: 0 };

    const chars = Array.isArray(data.characters) ? data.characters
        : (data.characters && Array.isArray(data.characters.main) ? data.characters.main : []);
    for (const item of chars) {
        if (!item) continue;
        if (typeof item === 'string') {
            if (upsertCharacter(s, { name: item })) stat.characters += 1;
            continue;
        }
        if (upsertCharacter(s, item)) stat.characters += 1;
    }

    for (const item of (Array.isArray(data.facts) ? data.facts : [])) {
        if (upsertFact(s, item || {})) stat.facts += 1;
    }
    for (const item of (Array.isArray(data.arcs) ? data.arcs : [])) {
        if (upsertArc(s, item || {})) stat.arcs += 1;
    }
    for (const item of (Array.isArray(data.events) ? data.events : [])) {
        const event = typeof item === 'string' ? { text: item } : (item || {});
        if (pushEvent(s, event)) stat.events += 1;
    }

    s.stats.lastAt = Date.now();
    s.stats.lastMessage = Math.max(0, chat().length - 1);
    s.stats.count += 1;
    saveStore();
    applyInjection();
    render();
    return stat;
}

function pickMessages(range) {
    const messages = chat();
    const take = Math.max(2, Math.min(200, Number(range) || 40));
    const slice = messages.slice(-take);
    return slice.filter((message) => !message.is_system && String(message.message || '').trim());
}

async function summarize(range, options = {}) {
    const messages = pickMessages(range);
    if (!messages.length) {
        toast('这段聊天还没有可整理的内容');
        return null;
    }
    const c = ctx();
    if (typeof c.generateQuietPrompt !== 'function') {
        toast('当前酒馆没有静默生成接口，无法自动整理', 'warn');
        return null;
    }
    busy(true);
    try {
        const prompt = summaryPrompt(messages);
        const reply = await c.generateQuietPrompt({
            quietPrompt: prompt,
            quietToLoud: false,
            responseLength: 1200,
        });
        const data = parseJsonLoose(reply);
        if (!data) {
            console.warn('[' + MODULE + '] 没能解析整理结果', reply);
            toast('整理结果不是合法 JSON，可以再试一次', 'warn');
            return null;
        }
        const stat = mergeSummary(data);
        const total = stat.characters + stat.facts + stat.arcs + stat.events;
        if (options.silent) return stat;
        toast(total
            ? '整理完成：人物 +' + stat.characters + '，事实 +' + stat.facts + '，剧情线 +' + stat.arcs + '，事件 +' + stat.events
            : '这段没有新的记忆点');
        return stat;
    } catch (error) {
        console.warn('[' + MODULE + '] 整理失败', error);
        toast('整理失败：' + (error && error.message ? error.message : error), 'warn');
        return null;
    } finally {
        busy(false);
    }
}

/* ---------------- 小白X 兼容导出 ---------------- */

function toLittleWhiteBox() {
    const s = store();
    return {
        json: {
            keywords: [],
            events: s.events.map((item) => ({
                summary: item.text,
                participants: item.participants,
                importance: 'normal',
            })),
            characters: {
                main: s.characters.filter((item) => item.tag === 'main').map((item) => ({
                    name: item.name,
                    profile: item.profile,
                })),
                secondary: s.characters.filter((item) => item.tag !== 'main').map((item) => ({
                    name: item.name,
                    profile: item.profile,
                })),
            },
            characterAliases: s.characters
                .flatMap((item) => item.aliases.map((alias) => ({ from: alias, to: item.name }))),
            arcs: s.arcs.map((item) => ({ name: item.name, trajectory: item.trajectory, moments: item.moments })),
            facts: s.facts.map((item) => ({ s: item.s, p: item.p, o: item.o, trend: item.trend, since: item.since })),
        },
        updatedAt: Date.now(),
    };
}

function mirrorToLWB() {
    const s = settings();
    if (!s.mirrorLWB) return;
    try {
        const meta = chatMeta();
        meta.extensions = meta.extensions || {};
        const bag = meta.extensions.LittleWhiteBox || (meta.extensions.LittleWhiteBox = {});
        bag.storySummary = toLittleWhiteBox();
        saveStore();
    } catch (error) {
        console.warn('[' + MODULE + '] 同步到小白X 失败', error);
    }
}

/* ---------------- 导入导出 ---------------- */

function exportJson() {
    return JSON.stringify({ ext: EXT_ID, version: VERSION, store: store() }, null, 2);
}

function importJson(text) {
    const data = parseJsonLoose(text);
    if (!data) {
        toast('这不是合法的 JSON', 'warn');
        return false;
    }
    const bag = root();
    if (!bag) return false;
    const incoming = data.store || data;
    bag.store = normalizeStore(incoming);
    saveStore();
    applyInjection();
    render();
    toast('已导入：' + bag.store.characters.length + ' 人 / ' + bag.store.facts.length + ' 条事实');
    return true;
}

function downloadText(filename, text) {
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ---------------- 界面 ---------------- */

const ui = {
    view: 'characters',
    mounted: false,
    editing: null,
    busy: false,
};

function busy(flag) {
    ui.busy = flag;
    const box = $('#mv-busy');
    if (box) box.hidden = !flag;
}

function render() {
    if (!ui.mounted) return;
    const body = $('#mv-body');
    if (!body) return;
    body.replaceChildren();
    if (ui.view === 'characters') renderCharacters(body);
    else if (ui.view === 'arcs') renderArcs(body);
    else if (ui.view === 'facts') renderFacts(body);
    else renderSettings(body);
    renderTabs();
    const s = store();
    const badge = $('#mv-count');
    if (badge) badge.textContent = String(s.characters.length || '');
    if (badge) badge.hidden = !s.characters.length;
}

function renderTabs() {
    document.querySelectorAll('#mv-tabs button').forEach((button) => {
        button.classList.toggle('on', button.dataset.view === ui.view);
    });
}

function section(title, hint) {
    const wrap = el('div', 'mv-section');
    const head = el('div', 'mv-section-head');
    head.append(el('span', 'mv-section-title', title));
    if (hint) head.append(el('span', 'mv-section-hint', hint));
    wrap.append(head);
    return wrap;
}

function renderCharacters(body) {
    const s = store();
    const box = section('人物', s.characters.length + ' 人');
    const tools = el('div', 'mv-tools');
    const detect = el('button', 'mv-btn', '从聊天识别人名');
    detect.type = 'button';
    detect.addEventListener('click', () => detectCharacters());
    const add = el('button', 'mv-btn ghost', '＋ 手动添加');
    add.type = 'button';
    add.addEventListener('click', () => openCharacter(null));
    tools.append(detect, add);
    box.append(tools);

    if (!s.characters.length) {
        box.append(el('p', 'mv-empty', '还没有人物。点「从聊天识别人名」先扫一遍，或者手动添加。'));
    }

    for (const item of s.characters) {
        const row = el('div', 'mv-row');
        const main = el('div', 'mv-row-main');
        const title = el('div', 'mv-row-title');
        title.append(el('b', '', item.name));
        if (item.aliases.length) title.append(el('span', 'mv-tag', item.aliases.join(' / ')));
        if (item.tag === 'side') title.append(el('span', 'mv-tag dim', '配角'));
        main.append(title);
        if (item.profile) main.append(el('div', 'mv-row-sub', clip(item.profile, 70)));
        const edit = el('button', 'mv-icon', '改');
        edit.type = 'button';
        edit.addEventListener('click', () => openCharacter(item));
        row.append(main, edit);
        box.append(row);
    }
    body.append(box);
}

function renderArcs(body) {
    const s = store();
    const box = section('剧情线', s.arcs.length + ' 条');
    const tools = el('div', 'mv-tools');
    const add = el('button', 'mv-btn ghost', '＋ 新建剧情线');
    add.type = 'button';
    add.addEventListener('click', () => openArc(null));
    tools.append(add);
    box.append(tools);

    if (!s.arcs.length) box.append(el('p', 'mv-empty', '还没有剧情线。整理一段对话后，模型会自动归纳。'));
    for (const item of s.arcs) {
        const row = el('div', 'mv-row');
        const main = el('div', 'mv-row-main');
        const title = el('div', 'mv-row-title');
        title.append(el('b', '', item.name));
        main.append(title);
        if (item.trajectory) main.append(el('div', 'mv-row-sub', clip(item.trajectory, 90)));
        if (item.moments.length) main.append(el('div', 'mv-row-sub dim', item.moments.slice(-3).join(' · ')));
        const edit = el('button', 'mv-icon', '改');
        edit.type = 'button';
        edit.addEventListener('click', () => openArc(item));
        row.append(main, edit);
        box.append(row);
    }
    body.append(box);
}

function renderFacts(body) {
    const s = store();
    const box = section('关系与事实', s.facts.length + ' 条');
    const tools = el('div', 'mv-tools');
    const add = el('button', 'mv-btn ghost', '＋ 新增一条');
    add.type = 'button';
    add.addEventListener('click', () => openFact(null));
    tools.append(add);
    box.append(tools);

    if (!s.facts.length) box.append(el('p', 'mv-empty', '还没有事实条目。'));
    for (const item of s.facts.slice(-80).reverse()) {
        const row = el('div', 'mv-row');
        const main = el('div', 'mv-row-main');
        main.append(el('div', 'mv-row-sub', item.s + '　' + item.p + '　' + item.o + (item.trend ? '（' + item.trend + '）' : '')));
        const del = el('button', 'mv-icon', '删');
        del.type = 'button';
        del.addEventListener('click', () => {
            const target = store();
            target.facts = target.facts.filter((fact) => factKey(fact) !== factKey(item));
            saveStore();
            applyInjection();
            render();
        });
        row.append(main, del);
        box.append(row);
    }
    body.append(box);
}

function field(label, control) {
    const wrap = el('div', 'mv-field');
    wrap.append(el('label', 'mv-field-label', label), control);
    return wrap;
}

function openCharacter(item) {
    ui.editing = item || null;
    const box = $('#mv-dialog');
    const body = box.querySelector('.mv-dialog-body');
    body.replaceChildren();
    box.querySelector('.mv-dialog-title').textContent = item ? '编辑人物' : '新增人物';

    const name = el('input', 'mv-input');
    name.value = item ? item.name : '';
    name.placeholder = '姓名（必填）';
    const alias = el('input', 'mv-input');
    alias.value = item ? item.aliases.join('、') : '';
    alias.placeholder = '别名，用、或逗号分隔';
    const profile = el('textarea', 'mv-input');
    profile.rows = 4;
    profile.value = item ? item.profile : '';
    profile.placeholder = '身份、处境、和主角的关系';
    const tag = el('select', 'mv-input');
    for (const [value, text] of [['main', '主要人物'], ['side', '配角']]) {
        const option = el('option', '', text);
        option.value = value;
        tag.append(option);
    }
    tag.value = item ? item.tag : 'main';

    body.append(field('姓名', name), field('别名', alias), field('档案', profile), field('分类', tag));
    box.hidden = false;
    box.dataset.mode = 'character';
    box._read = () => ({
        name: name.value,
        aliases: alias.value.split(/[、,，;；]/).map(nfkc).filter(Boolean),
        profile: profile.value,
        tag: tag.value,
    });
    box._onDelete = item ? () => {
        removeCharacter(store(), item.name);
        saveStore();
        applyInjection();
        render();
        closeDialog();
        toast('已删除 ' + item.name);
    } : null;
    syncDeleteButton();
    name.focus();
}

function openArc(item) {
    ui.editing = item || null;
    const box = $('#mv-dialog');
    const body = box.querySelector('.mv-dialog-body');
    body.replaceChildren();
    box.querySelector('.mv-dialog-title').textContent = item ? '编辑剧情线' : '新建剧情线';

    const name = el('input', 'mv-input');
    name.value = item ? item.name : '';
    name.placeholder = '剧情线名称';
    const trajectory = el('textarea', 'mv-input');
    trajectory.rows = 3;
    trajectory.value = item ? item.trajectory : '';
    trajectory.placeholder = '现在进行到哪一步';
    const moments = el('textarea', 'mv-input');
    moments.rows = 4;
    moments.value = item ? item.moments.join('\n') : '';
    moments.placeholder = '关键节点，一行一个';

    body.append(field('名称', name), field('进展', trajectory), field('节点', moments));
    box.hidden = false;
    box.dataset.mode = 'arc';
    box._read = () => ({
        name: name.value,
        trajectory: trajectory.value,
        moments: moments.value.split('\n').map(nfkc).filter(Boolean),
    });
    box._onDelete = item ? () => {
        const target = store();
        const key = nameKey(item.name);
        target.arcs = target.arcs.filter((arc) => nameKey(arc.name) !== key);
        saveStore();
        applyInjection();
        render();
        closeDialog();
        toast('已删除剧情线');
    } : null;
    syncDeleteButton();
    name.focus();
}

function openFact() {
    const box = $('#mv-dialog');
    const body = box.querySelector('.mv-dialog-body');
    body.replaceChildren();
    box.querySelector('.mv-dialog-title').textContent = '新增事实';

    const s = el('input', 'mv-input');
    s.placeholder = '主体，如 林昭';
    const p = el('input', 'mv-input');
    p.placeholder = '关系或属性，如 对主角';
    const o = el('input', 'mv-input');
    o.placeholder = '取值，如 保持警惕';
    const trend = el('input', 'mv-input');
    trend.placeholder = '变化（可选）';

    body.append(field('主体', s), field('关系', p), field('客体', o), field('变化', trend));
    box.hidden = false;
    box.dataset.mode = 'fact';
    box._read = () => ({ s: s.value, p: p.value, o: o.value, trend: trend.value });
    s.focus();
}

function closeDialog() {
    const box = $('#mv-dialog');
    if (box) {
        box.hidden = true;
        box._onDelete = null;
    }
    ui.editing = null;
}

function syncDeleteButton() {
    const button = $('#mv-dialog-del');
    const box = $('#mv-dialog');
    if (!button || !box) return;
    const has = typeof box._onDelete === 'function';
    button.hidden = !has;
    button.onclick = has ? box._onDelete : null;
}

function commitDialog() {
    const box = $('#mv-dialog');
    if (!box || box.hidden) return;
    const data = box._read ? box._read() : null;
    if (!data) return;
    const s = store();
    if (box.dataset.mode === 'character') {
        if (!nfkc(data.name)) { toast('姓名不能为空', 'warn'); return; }
        if (ui.editing && nameKey(ui.editing.name) !== nameKey(data.name)) removeCharacter(s, ui.editing.name);
        upsertCharacter(s, data);
    } else if (box.dataset.mode === 'arc') {
        if (!nfkc(data.name)) { toast('名称不能为空', 'warn'); return; }
        upsertArc(s, data);
    } else {
        const fact = upsertFact(s, data);
        if (!fact) { toast('三格都要填', 'warn'); return; }
    }
    saveStore();
    applyInjection();
    render();
    closeDialog();
}

function renderSettings(body) {
    const s = settings();
    const box = section('注入', '决定正文能不能看到这些记忆');

    const inject = el('input');
    inject.type = 'checkbox';
    inject.checked = !!s.inject;
    inject.addEventListener('change', () => { s.inject = inject.checked; saveSettings(); applyInjection(); });

    const depth = el('input', 'mv-input');
    depth.type = 'number';
    depth.min = '0';
    depth.max = '20';
    depth.value = String(s.depth);
    depth.addEventListener('change', () => { s.depth = Number(depth.value) || 0; saveSettings(); applyInjection(); });

    const maxChars = el('input', 'mv-input');
    maxChars.type = 'number';
    maxChars.min = '200';
    maxChars.max = '4000';
    maxChars.step = '100';
    maxChars.value = String(s.maxChars);
    maxChars.addEventListener('change', () => { s.maxChars = Number(maxChars.value) || MAX_CHARS_DEFAULT; saveSettings(); applyInjection(); });

    box.append(
        field('注入记忆库', inject),
        field('注入深度', depth),
        field('字数上限', maxChars),
    );

    const auto = section('自动整理', '每聊若干条自动总结一次');
    const autoOn = el('input');
    autoOn.type = 'checkbox';
    autoOn.checked = !!s.autoSummary;
    autoOn.addEventListener('change', () => { s.autoSummary = autoOn.checked; saveSettings(); });
    const every = el('input', 'mv-input');
    every.type = 'number';
    every.min = '5';
    every.value = String(s.autoEvery);
    every.addEventListener('change', () => { s.autoEvery = Number(every.value) || 30; saveSettings(); });
    const range = el('input', 'mv-input');
    range.type = 'number';
    range.min = '6';
    range.value = String(s.range);
    range.addEventListener('change', () => { s.range = Number(range.value) || 40; saveSettings(); });
    auto.append(field('开启自动整理', autoOn), field('每多少条', every), field('每次整理多少条', range));

    const act = section('操作', '');
    const row = el('div', 'mv-tools');
    const run = el('button', 'mv-btn', '整理最近 ' + s.range + ' 条');
    run.type = 'button';
    run.addEventListener('click', () => summarize(s.range));
    const mirror = el('button', 'mv-btn ghost', '导出小白X 格式');
    mirror.type = 'button';
    mirror.addEventListener('click', () => {
        downloadText('story-summary.json', JSON.stringify(toLittleWhiteBox(), null, 2));
        toast('已导出，可直接喂给小白X 的剧情总结');
    });
    row.append(run, mirror);
    act.append(row);
    body.append(box, auto, act);

    const data = section('数据', '');
    const dump = el('textarea', 'mv-input');
    dump.rows = 6;
    dump.value = exportJson();
    const row2 = el('div', 'mv-tools');
    const copy = el('button', 'mv-btn ghost', '复制导出');
    copy.type = 'button';
    copy.addEventListener('click', () => {
        dump.select();
        if (navigator.clipboard) navigator.clipboard.writeText(dump.value).then(() => toast('已复制'), () => toast('复制失败', 'warn'));
    });
    const load = el('button', 'mv-btn ghost', '导入这段 JSON');
    load.type = 'button';
    load.addEventListener('click', () => importJson(dump.value));
    const clear = el('button', 'mv-btn danger', '清空本聊天记忆');
    clear.type = 'button';
    clear.addEventListener('click', () => {
        const bag = root();
        if (!bag) return;
        bag.store = emptyStore();
        saveStore();
        applyInjection();
        render();
        toast('已清空');
    });
    row2.append(copy, load, clear);
    data.append(dump, row2);
    body.append(data);

    const about = section('关于', '');
    about.append(el('p', 'mv-note', '记忆库 v' + VERSION + '：只存人物、关系、剧情线、事件四类信息，数据保存在本聊天的 metadata 里，不进世界书、不改角色卡。'));
    body.append(about);
}

function buildUi() {
    const launcher = el('button', 'mv-launcher', '忆');
    launcher.id = 'mv-launcher';
    launcher.type = 'button';
    launcher.title = '记忆库';

    const panel = el('div', 'mv-panel');
    panel.id = 'mv-panel';
    panel.hidden = true;

    const head = el('div', 'mv-head');
    const title = el('div', 'mv-title');
    title.append(el('b', '', '记忆库'));
    const count = el('span', 'mv-badge');
    count.id = 'mv-count';
    count.hidden = true;
    title.append(count);

    const tabs = el('div', 'mv-tabs');
    tabs.id = 'mv-tabs';
    for (const [view, text] of [['characters', '人物'], ['arcs', '剧情'], ['facts', '事实'], ['settings', '设置']]) {
        const button = el('button', '', text);
        button.type = 'button';
        button.dataset.view = view;
        button.addEventListener('click', () => { ui.view = view; render(); });
        tabs.append(button);
    }
    const close = el('button', 'mv-close', '×');
    close.type = 'button';
    close.addEventListener('click', () => { panel.hidden = true; });

    head.append(title, tabs, close);

    const busyBar = el('div', 'mv-busy');
    busyBar.id = 'mv-busy';
    busyBar.hidden = true;
    busyBar.textContent = '正在整理记忆…';

    const bodyBox = el('div', 'mv-body');
    bodyBox.id = 'mv-body';

    panel.append(head, busyBar, bodyBox);

    const dialog = el('div', 'mv-dialog');
    dialog.id = 'mv-dialog';
    dialog.hidden = true;
    const card = el('div', 'mv-dialog-card');
    const dTitle = el('div', 'mv-dialog-title', '');
    const dBody = el('div', 'mv-dialog-body');
    const dFoot = el('div', 'mv-dialog-foot');
    const del = el('button', 'mv-btn danger', '删除');
    del.type = 'button';
    del.id = 'mv-dialog-del';
    del.hidden = true;
    const cancel = el('button', 'mv-btn ghost', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', closeDialog);
    const ok = el('button', 'mv-btn', '保存');
    ok.type = 'button';
    ok.addEventListener('click', commitDialog);
    dFoot.append(del, el('span', 'mv-spacer'), cancel, ok);
    card.append(dTitle, dBody, dFoot);
    dialog.append(card);
    dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(); });

    const notice = el('div', 'mv-toast');
    notice.id = 'mv-toast';
    notice.hidden = true;

    document.body.append(launcher, panel, dialog, notice);

    launcher.addEventListener('click', () => {
        panel.hidden = !panel.hidden;
        if (!panel.hidden) render();
    });

    ui.mounted = true;
    render();
}

/* ---------------- 事件 ---------------- */

function lastMessageIndex() {
    return Math.max(0, chat().length - 1);
}

function maybeAutoSummarize() {
    const s = settings();
    if (!s.autoSummary) return;
    const st = store();
    const gap = lastMessageIndex() - Number(st.stats.lastMessage || 0);
    if (gap < Number(s.autoEvery || 30)) return;
    summarize(s.range, { silent: true }).then((stat) => {
        if (stat) toast('自动整理了一次记忆 (' + (stat.characters + stat.facts + stat.arcs) + ' 项)');
    });
}

function bindEvents() {
    const c = ctx();
    const source = c.eventSource || window.eventSource;
    const types = c.eventTypes || window.event_types || {};
    if (!source || typeof source.on !== 'function') return;

    const on = (name, handler) => {
        if (!name) return;
        source.on(name, () => {
            try {
                handler();
            } catch (error) {
                console.warn('[' + MODULE + '] 事件处理失败 ' + name, error);
            }
        });
    };

    on(types.MESSAGE_RECEIVED, () => { maybeAutoSummarize(); mirrorToLWB(); });
    on(types.CHAT_CHANGED, () => {
        root();
        applyInjection();
        render();
    });
    on(types.GENERATION_STARTED, () => { if (settings().inject) applyInjection(); });
}

/* ---------------- 启动 ---------------- */

function init() {
    if (window.__memoryVaultMounted) return;
    window.__memoryVaultMounted = true;
    buildUi();
    root();
    bindEvents();
    applyInjection();
    console.log('[' + MODULE + '] v' + VERSION + ' 已加载');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
    init();
}

export { buildMemoryText, detectCharacters, importJson, mergeSummary, summarize, toLittleWhiteBox };