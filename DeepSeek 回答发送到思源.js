// ==UserScript==
// @name                       DeepSeek 回答发送到思源
// @name:zh-CN                 DeepSeek 回答发送到思源
// @name:en                    DeepSeek Answer to SiYuan
// @namespace                  https://www.runningcheese.com/userscripts
// @author                     RunningCheese
// @version                    1.2.2
// @description                在 DeepSeek 对话页每条回答下方添加「思源」按钮，一键把回答转为 Markdown 发送到思源笔记；支持多选多条回答批量发送（可一键全选当前对话的全部回答，包括虚拟列表未加载的历史回答），同一对话再次发送会追加到同一文档；右键按钮可设置笔记本与 API token
// @description:zh-CN          在 DeepSeek 对话页每条回答下方添加「思源」按钮，一键把回答转为 Markdown 发送到思源笔记；支持多选多条回答批量发送（可一键全选当前对话的全部回答，包括虚拟列表未加载的历史回答），同一对话再次发送会追加到同一文档；右键按钮可设置笔记本与 API token
// @description:en             Add a SiYuan button under each DeepSeek answer; supports multi-select batch sending and appending repeated sends in the same chat to the same document
// @match                      https://chat.deepseek.com/*
// @icon                       https://fe-static.deepseek.com/chat/favicon.svg
// @run-at                     document-idle
// @grant                      GM_registerMenuCommand
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const ACCENT = '#1F75EE';
    const BTN_CLASS = 'ds-sy-send-btn';
    const SEL_BTN_CLASS = 'ds-sy-sel-btn';
    const TOOLBAR_ID = 'ds-sy-multi';
    const STYLE_ID = 'ds-sy-style';

    // ==================== Toast 提示 ====================
    const toasts = [], TH = 60;
    const initToastStyle = () => {
        if (document.getElementById('ds-sy-toast-style')) return;
        const s = document.createElement('style');
        s.id = 'ds-sy-toast-style';
        s.textContent = '.ds-sy-toast{position:fixed;top:30px;left:50%;background:#1F75EE;color:#fff;padding:14px 24px;border-radius:10px;font-size:14px;box-shadow:0 2px 12px rgba(0,0,0,.15);z-index:2147483000;pointer-events:none;opacity:0;transition:transform .3s,opacity .3s;}';
        document.head.appendChild(s);
    };

    function showToast(msg, dur = 1500) {
        initToastStyle();
        const t = document.createElement('div');
        t.className = 'ds-sy-toast';
        t.textContent = msg;
        t.style.transform = `translate(-50%,${toasts.length * TH}px)`;
        document.body.appendChild(t);
        toasts.push(t);
        requestAnimationFrame(() => { t.style.opacity = '1'; });
        setTimeout(() => {
            t.style.opacity = '0';
            setTimeout(() => {
                t.remove();
                const i = toasts.indexOf(t);
                if (i > -1) {
                    toasts.splice(i, 1);
                    toasts.forEach((tt, j) => { tt.style.transform = `translate(-50%,${j * TH}px)`; });
                }
            }, 500);
        }, dur);
    }

    // ==================== 思源笔记同步 ====================
    // 依赖思源内核 HTTP API（默认 http://127.0.0.1:6806），内核允许跨域，可直接请求
    const SIYUAN_BASE = 'http://127.0.0.1:6806';
    const SY_CFG_KEY = 'ds-siyuan-cfg';
    const SY_DOC_MAP_KEY = 'ds-siyuan-doc-map';

    function syCfgLoad() {
        const def = { token: '', notebook: '', parent: 'DeepSeek' };
        try { return Object.assign(def, JSON.parse(localStorage.getItem(SY_CFG_KEY) || '{}')); }
        catch (e) { return def; }
    }

    function syCfgSave(cfg) {
        try { localStorage.setItem(SY_CFG_KEY, JSON.stringify(cfg)); } catch (e) {}
    }

    async function syApi(apiPath, body, cfg) {
        const c = cfg || syCfgLoad();
        const headers = { 'Content-Type': 'application/json' };
        if (c.token) headers.Authorization = 'Token ' + c.token;
        const resp = await fetch(SIYUAN_BASE + apiPath, { method: 'POST', headers, body: JSON.stringify(body || {}) });
        if (resp.status === 401) {
            // 思源对跨站请求一律拒绝，唯一凭据是 API token
            let msg = '';
            try { msg = (await resp.json()).msg || ''; } catch (e) {}
            throw new Error(/跨站/.test(msg) ? '未填写 API token（思源 → 设置 → 关于）' : 'API token 不正确');
        }
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const data = await resp.json();
        if (data.code !== 0) throw new Error(data.msg || ('错误码 ' + data.code));
        return data.data;
    }

    function syErrMsg(err) {
        const m = String((err && err.message) || err || '');
        if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '未连接到思源，请确认思源桌面端已启动';
        if (/Mixed Content/i.test(m)) return '浏览器拦截了 HTTPS 页面访问本地思源，请检查脚本设置';
        return /token|API/i.test(m) ? m : '发送失败：' + m;
    }

    function safeName(name, max = 96) {
        const s = String(name || '')
            .replace(/[\\/:*?"<>|\r\n\t]/g, '-')
            .replace(/\s+/g, ' ')
            .replace(/^[.\s-]+|[.\s]+$/g, '')
            .slice(0, max)
            .trim();
        return s || '无标题';
    }

    function getChatTitle() {
        let t = String(document.title || '').replace(/\s*[-–—|]\s*DeepSeek.*$/i, '').trim();
        if (!t || /^DeepSeek$/i.test(t)) t = 'DeepSeek 对话';
        return t;
    }

    // ==================== 回答 DOM → Markdown ====================
    function mathTex(el) {
        const ann = el.querySelector('annotation[encoding="application/x-tex"]');
        if (ann && ann.textContent.trim()) return ann.textContent.trim();
        const ml = el.querySelector('.katex-mathml');
        if (ml && ml.textContent.trim()) return ml.textContent.trim();
        return '';
    }

    function convCodeBlock(el) {
        const codeEl = el.querySelector('code') || el;
        let code = codeEl.textContent || '';
        code = code.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
        let lang = '';
        const block = el.closest('.md-code-block');
        if (block) {
            const info = block.querySelector('.md-code-block-infostring');
            if (info) lang = (info.textContent || '').trim().split(/\s+/)[0] || '';
        }
        if (!lang) {
            const m = String(codeEl.className || '').match(/language-([\w+#.-]+)/i);
            if (m) lang = m[1];
        }
        if (/^(plaintext|text)$/i.test(lang)) lang = '';
        return '\n\n```' + lang + '\n' + code + '\n```\n\n';
    }

    function convTable(table) {
        const rows = [];
        table.querySelectorAll('tr').forEach(tr => {
            const cells = [...tr.children].filter(c => /^T[HD]$/i.test(c.tagName));
            if (!cells.length) return;
            rows.push(cells.map(c => convChildren(c, 0)
                .replace(/\s+/g, ' ')
                .replace(/\|/g, '\\|')
                .trim()));
        });
        if (!rows.length) return '';
        const cols = Math.max(...rows.map(r => r.length));
        const line = cells => '| ' + Array.from({ length: cols }, (_, i) => cells[i] || '').join(' | ') + ' |';
        const sep = '| ' + Array.from({ length: cols }, () => '---').join(' | ') + ' |';
        let out = '\n\n' + line(rows[0]) + '\n' + sep;
        for (let i = 1; i < rows.length; i++) out += '\n' + line(rows[i]);
        return out + '\n\n';
    }

    function convList(el, depth) {
        const ordered = el.tagName === 'OL';
        let idx = parseInt(el.getAttribute('start') || '1', 10) || 1;
        const lines = [];
        const items = [...el.children].filter(c => c.tagName === 'LI');
        for (const li of items) {
            const marker = ordered ? (idx++) + '. ' : '- ';
            const parts = [];
            let nested = '';
            for (const ch of li.childNodes) {
                if (ch.nodeType === 1 && (ch.tagName === 'UL' || ch.tagName === 'OL')) {
                    nested += convList(ch, depth + 1);
                } else {
                    parts.push(convNode(ch, depth));
                }
            }
            let text = parts.join('')
                .replace(/[ \t]+\n/g, '\n')
                .replace(/\n{2,}/g, '\n')
                .trim();
            const pad = '  '.repeat(depth);
            const contPad = pad + '  ';
            const tlines = text.split('\n');
            lines.push(pad + marker + (tlines[0] || ''));
            for (let i = 1; i < tlines.length; i++) lines.push(contPad + tlines[i]);
            if (nested) {
                nested.replace(/^\n+|\n+$/g, '').split('\n').forEach(l => lines.push(l));
            }
        }
        return '\n\n' + lines.join('\n') + '\n\n';
    }

    function convBlockquote(el) {
        const inner = convChildren(el, 0).trim();
        if (!inner) return '';
        return '\n\n' + inner.split('\n').map(l => l ? '> ' + l : '>').join('\n') + '\n\n';
    }

    const BLOCK_SELECTOR = 'p,div,section,article,header,footer,main,aside,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,table,thead,tbody,tr,td,th,hr,figure,figcaption,details,summary';
    function isBlockEl(el) {
        return !!(el && el.nodeType === 1 && el.matches && el.matches(BLOCK_SELECTOR));
    }

    function convNode(node, depth) {
        if (node.nodeType === 3) {
            const raw = node.nodeValue || '';
            const cleaned = raw.replace(/[\u200b\u200c\u200d\ufeff]/g, '');
            if (!cleaned.trim()) {
                // 纯空白文本节点：如果紧挨着块级元素（HTML 换行缩进），直接丢掉；行内元素之间的空格则保留
                const parent = node.parentElement;
                if (parent && parent.closest && parent.closest('pre')) return raw;
                const prev = node.previousElementSibling;
                const next = node.nextElementSibling;
                if (isBlockEl(prev) || isBlockEl(next)) return '';
                if (!prev && !next) return '';
            }
            return cleaned
                .replace(/\u00a0/g, ' ')
                .replace(/[ \t\r\n]+/g, ' ');
        }
        if (node.nodeType !== 1) return '';

        const el = node;
        const tag = el.tagName.toLowerCase();
        const cls = el.classList;

        // 公式（KaTeX / MathJax）：先于 svg 跳过规则处理
        if (cls.contains('ds-markdown-math') || cls.contains('ds-markdown-math-display') || cls.contains('ds-markdown-math-svg') || cls.contains('katex') || cls.contains('katex-display')) {
            const tex = mathTex(el);
            if (tex) {
                const display = cls.contains('ds-markdown-math-display') || cls.contains('katex-display')
                    || !!(el.parentElement && el.parentElement.closest('.ds-markdown-math-display'));
                return display ? '\n\n$$\n' + tex + '\n$$\n\n' : '$' + tex + '$';
            }
            if (tag === 'svg') return '';
        }

        // 跳过脚本、按钮、图标等非正文元素
        if (['script', 'style', 'noscript', 'button', 'textarea', 'select', 'input', 'svg', 'annotation'].includes(tag)) return '';
        if (cls.contains('md-code-block-banner-wrap') || cls.contains('md-code-block-banner') || cls.contains('md-code-block-footer') || cls.contains('ds-markdown-code-copy-button') || cls.contains('md-code-block-action')) return '';

        if (tag === 'pre') return convCodeBlock(el);
        if (tag === 'code') return '`' + (el.textContent || '').replace(/`/g, '\\`') + '`';
        if (tag === 'br') return '  \n';
        if (tag === 'hr') return '\n\n---\n\n';
        if (tag === 'img') {
            const src = el.getAttribute('data-src') || el.currentSrc || el.src || '';
            if (!src) return '';
            return '![' + (el.getAttribute('alt') || '') + '](' + src + ')';
        }
        if (tag === 'a') {
            const href = el.getAttribute('href') || '';
            const text = convChildren(el, depth).trim();
            if (!href || /^javascript:/i.test(href)) return text;
            return '[' + (text || href) + '](' + href + ')';
        }
        if (tag === 'strong' || tag === 'b') {
            const t = convChildren(el, depth).trim();
            return t ? '**' + t + '**' : '';
        }
        if (tag === 'em' || tag === 'i') {
            const t = convChildren(el, depth).trim();
            return t ? '*' + t + '*' : '';
        }
        if (tag === 'del' || tag === 's' || tag === 'strike') {
            const t = convChildren(el, depth).trim();
            return t ? '~~' + t + '~~' : '';
        }
        if (/^h[1-6]$/.test(tag)) {
            const t = convChildren(el, depth).trim().replace(/\n+/g, ' ');
            return t ? '\n\n' + '#'.repeat(+tag[1]) + ' ' + t + '\n\n' : '';
        }
        if (tag === 'p') {
            const t = convChildren(el, depth).trim();
            return t ? t + '\n\n' : '';
        }
        if (tag === 'ul' || tag === 'ol') return convList(el, depth || 0);
        if (tag === 'blockquote') return convBlockquote(el);
        if (tag === 'table') return convTable(el);

        // div / section 等：按子节点拼接
        return convChildren(el, depth);
    }

    function convChildren(el, depth) {
        let out = '';
        for (const ch of el.childNodes) out += convNode(ch, depth);
        return out;
    }

    function domToMarkdown(root) {
        const clone = root.cloneNode(true);
        // 去掉代码块顶栏、复制按钮、工具条等界面元素
        clone.querySelectorAll('.md-code-block-banner-wrap, .md-code-block-footer, button, .ds-markdown-code-copy-button, .md-code-block-action').forEach(n => n.remove());
        let text = convChildren(clone, 0);
        text = text
            .replace(/\r\n/g, '\n')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .replace(/^\s+|\s+$/g, '');
        return text;
    }

    function buildSiyuanMarkdown(contentEl) {
        const body = domToMarkdown(contentEl);
        const title = getChatTitle();
        const meta = ['来源：DeepSeek', '对话：' + title, '链接：' + location.href];
        return { text: '> ' + meta.join('　｜　') + '\n\n' + body, empty: !body, title };
    }

    // 父文档不存在时自动创建一个，避免首次发送因为父路径不存在而失败
    async function ensureParentDoc(c, parent) {
        if (!parent) return;
        const hpath = '/' + parent;
        try {
            const ids = await syApi('/api/filetree/getIDsByHPath', { notebook: c.notebook, path: hpath }, c);
            if (ids && ids.length) return;
            await syApi('/api/filetree/createDocWithMd', { notebook: c.notebook, path: hpath, markdown: '' }, c);
        } catch (e) { /* 忽略，后续创建失败时再提示 */ }
    }

    // 用 DeepSeek 对话 id 作为同一页面的标识（标题改名后仍能认回同一篇思源文档）
    function syChatKey() {
        const m = location.pathname.match(/\/a\/chat\/s\/([^/?#]+)/);
        return m ? 'chat:' + m[1] : 'title:' + getChatTitle();
    }

    function syDocMapLoad() {
        try { return JSON.parse(localStorage.getItem(SY_DOC_MAP_KEY) || '{}') || {}; }
        catch (e) { return {}; }
    }

    function syDocMapSave(map) {
        try { localStorage.setItem(SY_DOC_MAP_KEY, JSON.stringify(map)); } catch (e) {}
    }

    async function sendToSiyuan(built, cfg) {
        const c = cfg || syCfgLoad();
        const parent = String(c.parent || '').trim().replace(/^\/+|\/+$/g, '');
        await ensureParentDoc(c, parent);
        const path = (parent ? '/' + parent : '') + '/' + safeName(built.title);
        const key = syChatKey();
        const map = syDocMapLoad();

        // 1) 优先用本对话上次保存的文档 id（标题改了也不会另建）
        let docId = '';
        const cached = map[key];
        if (cached && cached.id && cached.notebook === c.notebook) {
            try {
                const exists = await syApi('/api/block/checkBlockExist', { id: cached.id }, c);
                if (exists) docId = cached.id;
            } catch (e) { /* 校验失败时继续按路径查找 */ }
        }

        // 2) 没有记录或文档被删时，按路径查找思源里已有的同名文档
        if (!docId) {
            try {
                const ids = await syApi('/api/filetree/getIDsByHPath', { notebook: c.notebook, path }, c);
                if (ids && ids.length) docId = ids[0];
            } catch (e) { /* 查询失败则按新建处理 */ }
        }

        if (docId) {
            // 同一页面：追加到已有文档末尾，用分隔线隔开多次发送的内容
            await syApi('/api/block/appendBlock', {
                dataType: 'markdown',
                data: '\n\n---\n\n' + built.text,
                parentID: docId,
            }, c);
            map[key] = { id: docId, notebook: c.notebook, path };
            syDocMapSave(map);
            return { path, appended: true };
        }

        const newId = await syApi('/api/filetree/createDocWithMd', {
            notebook: c.notebook,
            path,
            markdown: built.text,
        }, c);
        if (newId) {
            map[key] = { id: newId, notebook: c.notebook, path };
            syDocMapSave(map);
        }
        return { path, appended: false };
    }

    function openSiyuanSettings(hint) {
        document.getElementById('ds-sy-set')?.remove();
        const cfg = syCfgLoad();

        const overlay = document.createElement('div');
        overlay.id = 'ds-sy-set';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:2147483001;display:flex;align-items:center;justify-content:center;';
        const box = document.createElement('div');
        box.style.cssText = 'background:#fff;border-radius:12px;width:90vw;max-width:440px;box-shadow:0 8px 32px rgba(0,0,0,.3);font-size:14px;color:#333;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;';
        overlay.appendChild(box);

        const label = 'margin-bottom:6px;color:#666;font-size:13px;';
        const input = 'width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #ddd;border-radius:6px;font-size:14px;color:#333;background:#fff;';
        box.innerHTML = `
            <div style="padding:16px 20px;border-bottom:1px solid #eee;font-size:15px;font-weight:bold;">同步到思源笔记</div>
            <div style="padding:16px 20px 14px;">
                ${hint ? `<div style="color:#d9534f;font-size:13px;margin-bottom:10px;">${hint}</div>` : ''}
                <div style="${label}">笔记本</div>
                <select id="ds-sy-nb" style="${input}"><option value="">读取中…</option></select>
                <div style="${label}margin-top:12px;">父文档路径（留空则保存到笔记本根目录）</div>
                <input id="ds-sy-parent" type="text" placeholder="DeepSeek" style="${input}">
                <div style="${label}margin-top:12px;">API token（思源 → 设置 → 关于 → 复制 API token）</div>
                <input id="ds-sy-token" type="password" placeholder="必填，用于跨站调用思源接口" style="${input}">
                <div id="ds-sy-status" style="color:#999;font-size:12px;line-height:1.6;margin-top:10px;min-height:18px;"></div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 20px;border-top:1px solid #eee;">
                <button id="ds-sy-test" style="padding:7px 14px;border:1px solid #ddd;background:#fff;border-radius:6px;cursor:pointer;font-size:13px;">测试连接</button>
                <div style="display:flex;gap:8px;">
                    <button id="ds-sy-cancel" style="padding:7px 14px;border:none;background:#f0f0f0;border-radius:6px;cursor:pointer;font-size:13px;">取消</button>
                    <button id="ds-sy-ok" style="padding:7px 14px;border:none;background:${ACCENT};color:#fff;border-radius:6px;cursor:pointer;font-size:13px;">保存</button>
                </div>
            </div>`;

        const sel = box.querySelector('#ds-sy-nb');
        const parentEl = box.querySelector('#ds-sy-parent');
        const tokenEl = box.querySelector('#ds-sy-token');
        const status = box.querySelector('#ds-sy-status');
        parentEl.value = cfg.parent || 'DeepSeek';
        tokenEl.value = cfg.token || '';

        const loadNotebooks = async () => {
            const token = tokenEl.value.trim();
            if (!token) {
                sel.innerHTML = '<option value="">未连接</option>';
                status.textContent = '请先填写思源 API token';
                return;
            }
            try {
                const data = await syApi('/api/notebook/lsNotebooks', {}, { token });
                const list = (data.notebooks || []).filter(n => !n.closed);
                // 刷新列表时保留用户当前选中的笔记本（例如点“测试连接”时）
                const prev = sel.value;
                sel.innerHTML = list.length
                    ? list.map(n => `<option value="${n.id}">${n.name}</option>`).join('')
                    : '<option value="">（没有打开的笔记本）</option>';
                if (list.some(n => n.id === prev)) sel.value = prev;
                else if (list.some(n => n.id === cfg.notebook)) sel.value = cfg.notebook;
                status.textContent = '已连接思源，共 ' + list.length + ' 个笔记本';
            } catch (e) {
                sel.innerHTML = '<option value="">未连接</option>';
                status.textContent = syErrMsg(e) + '（http://127.0.0.1:6806）';
            }
        };
        loadNotebooks();

        // 粘贴 token 后自动刷新笔记本列表
        let tokenTimer = null;
        tokenEl.addEventListener('input', () => {
            clearTimeout(tokenTimer);
            tokenTimer = setTimeout(loadNotebooks, 500);
        });

        box.querySelector('#ds-sy-test').onclick = async () => {
            status.textContent = '测试中…';
            try {
                const v = await syApi('/api/system/version', {}, { token: tokenEl.value.trim() });
                status.textContent = '连接成功，思源版本 ' + v;
                loadNotebooks();
            } catch (e) {
                status.textContent = syErrMsg(e);
            }
        };
        box.querySelector('#ds-sy-ok').onclick = () => {
            syCfgSave({ token: tokenEl.value.trim(), notebook: sel.value || '', parent: parentEl.value.trim() });
            overlay.remove();
            showToast('思源设置已保存');
            scan();
        };
        box.querySelector('#ds-sy-cancel').onclick = () => overlay.remove();
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

        document.body.appendChild(overlay);
    }

    // ==================== 按钮注入 ====================
    // 图标与知乎脚本的「发送到思源」一致
    const SySVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.6v7"/><path d="M5.2 6.9 8 9.7l2.8-2.8"/><path d="M2.8 10.8v1.5a1.3 1.3 0 0 0 1.3 1.3h7.8a1.3 1.3 0 0 0 1.3-1.3v-1.5"/></svg>';
    const BTN_HTML = SySVG + '<span class="ds-sy-btn-label">思源</span>';

    function injectStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .${BTN_CLASS}{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 8px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#4d5358);font-size:12px;line-height:1;font-family:inherit;white-space:nowrap;cursor:pointer;transition:background .15s,color .15s;flex:none;}
            .${BTN_CLASS}:hover{background:rgba(127,127,127,.12);color:${ACCENT};}
            .${BTN_CLASS}[data-state="loading"]{color:${ACCENT};opacity:.75;cursor:default;}
            .${BTN_CLASS}[data-state="ok"]{color:#18a058;}
            .${BTN_CLASS}[data-state="err"]{color:#d03050;}
            .${BTN_CLASS} svg{width:15px;height:15px;flex:none;}
            .${BTN_CLASS} .ds-sy-btn-label{font-size:12px;line-height:1;}
            .${SEL_BTN_CLASS}{display:none;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 8px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#4d5358);font-size:12px;line-height:1;font-family:inherit;white-space:nowrap;cursor:pointer;transition:background .15s,color .15s;flex:none;}
            body.ds-sy-multi-on .${SEL_BTN_CLASS}{display:inline-flex;}
            .${SEL_BTN_CLASS}:hover{background:rgba(127,127,127,.12);color:${ACCENT};}
            .${SEL_BTN_CLASS} .ds-sy-sel-box{width:14px;height:14px;border:1.5px solid currentColor;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;font-size:10px;line-height:1;flex:none;box-sizing:border-box;}
            .${SEL_BTN_CLASS}.is-selected{color:${ACCENT};font-weight:600;}
            .${SEL_BTN_CLASS}.is-selected .ds-sy-sel-box{background:${ACCENT};border-color:${ACCENT};color:#fff;}
            #${TOOLBAR_ID}{position:fixed;right:20px;bottom:112px;z-index:2147482990;display:flex;align-items:center;gap:8px;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;}
            #${TOOLBAR_ID} .ds-sy-multi-toggle{padding:8px 14px;border:1px solid rgba(31,117,238,.35);border-radius:999px;background:#fff;color:${ACCENT};font-size:13px;font-weight:600;line-height:1;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.12);white-space:nowrap;}
            #${TOOLBAR_ID} .ds-sy-multi-toggle:hover{background:#F2F7FF;}
            #${TOOLBAR_ID} .ds-sy-multi-panel{display:none;align-items:center;gap:8px;background:#fff;border:1px solid #e5e7eb;border-radius:999px;padding:6px 8px 6px 14px;box-shadow:0 4px 18px rgba(0,0,0,.16);font-size:13px;color:#333;white-space:nowrap;}
            #${TOOLBAR_ID}.is-active .ds-sy-multi-toggle{display:none;}
            #${TOOLBAR_ID}.is-active .ds-sy-multi-panel{display:flex;}
            #${TOOLBAR_ID} .ds-sy-multi-count{color:#555;font-size:12px;}
            #${TOOLBAR_ID} .ds-sy-multi-send{padding:6px 12px;border:none;border-radius:999px;background:${ACCENT};color:#fff;font-size:12px;font-weight:600;line-height:1;cursor:pointer;}
            #${TOOLBAR_ID} .ds-sy-multi-send:disabled{opacity:.55;cursor:default;}
            #${TOOLBAR_ID} .ds-sy-multi-selectall,#${TOOLBAR_ID} .ds-sy-multi-clear,#${TOOLBAR_ID} .ds-sy-multi-exit{padding:6px 10px;border:none;border-radius:999px;background:#f2f3f5;color:#555;font-size:12px;line-height:1;cursor:pointer;}
            #${TOOLBAR_ID} .ds-sy-multi-selectall:hover,#${TOOLBAR_ID} .ds-sy-multi-clear:hover,#${TOOLBAR_ID} .ds-sy-multi-exit:hover{background:#e8eaee;color:#333;}
            #${TOOLBAR_ID} button:hover{filter:brightness(.97);}
        `;
        document.head.appendChild(style);
    }

    function setBtnState(btn, state, label) {
        btn.dataset.state = state;
        const lbl = btn.querySelector('.ds-sy-btn-label');
        if (lbl) lbl.textContent = label || '思源';
        btn.disabled = (state === 'loading');
    }

    // 找到回答内容下方那一排操作按钮（复制、重新生成、点赞……）的容器
    function findActionBar(msgEl) {
        let sib = msgEl.nextElementSibling;
        while (sib) {
            if (sib.nodeType === 1) {
                const n = sib.querySelectorAll('button, [role="button"]').length;
                if (n >= 2) return sib;
            }
            sib = sib.nextElementSibling;
        }
        return null;
    }

    function findContentForButton(btn) {
        const bar = btn.parentElement;
        if (!bar) return null;
        // 优先找同一操作栏前面的回答，避免同一容器里有多条回答时取错
        let prev = bar.previousElementSibling;
        while (prev) {
            if (prev.matches && prev.matches('.ds-assistant-message-main-content')) return prev;
            const c = prev.querySelector && prev.querySelector('.ds-assistant-message-main-content');
            if (c) return c;
            prev = prev.previousElementSibling;
        }
        const root = bar.parentElement;
        if (root) {
            const c = root.querySelector('.ds-assistant-message-main-content');
            if (c) return c;
        }
        return null;
    }

    async function onSendClick(btn) {
        if (btn.dataset.state === 'loading') return;
        const content = findContentForButton(btn);
        if (!content) { showToast('ⓘ 未找到回答内容', 2000); return; }

        const built = buildSiyuanMarkdown(content);
        if (built.empty) { showToast('ⓘ 未获取到回答内容，请刷新页面后重试', 2200); return; }

        const cfg = syCfgLoad();
        if (!cfg.token || !cfg.notebook) {
            openSiyuanSettings(cfg.token ? '请先选择要保存到的笔记本' : '首次使用请填写思源 API token');
            return;
        }

        setBtnState(btn, 'loading', '发送中…');
        try {
            const res = await sendToSiyuan(built, cfg);
            setBtnState(btn, 'ok', '已发送');
            showToast((res.appended ? '已追加到思源：' : '已保存到思源：') + res.path, 2200);
            setTimeout(() => { if (btn.isConnected) setBtnState(btn, 'idle'); }, 1800);
        } catch (err) {
            console.log('[DeepSeek→思源]', err);
            setBtnState(btn, 'err', '失败');
            showToast('ⓘ ' + syErrMsg(err), 2600);
            setTimeout(() => { if (btn.isConnected) setBtnState(btn, 'idle'); }, 2200);
        }
    }

    function createBtn() {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = BTN_CLASS;
        btn.title = '发送到思源笔记（同一对话追加到同一文档，右键设置）';
        btn.dataset.state = 'idle';
        btn.innerHTML = BTN_HTML;
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            onSendClick(btn);
        });
        btn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openSiyuanSettings();
        });
        return btn;
    }

    // ==================== 多选回答批量发送 ====================
    const selected = new Map(); // key -> { text, title, order }
    let multiMode = false;
    let selSeq = 0;
    let lastChatKey = '';
    let fullSelectCount = 0;      // 一次“全选全部回答”完成后选中的条数
    let fullSelectRunning = false;
    let fullSelectRunId = 0;      // 用于取消正在进行的滚动收集
    let fullSelectProgress = 0;
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    function hashText(str) {
        let h = 5381;
        for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
        return 'a' + (h >>> 0).toString(36) + '_' + str.length.toString(36);
    }

    // DeepSeek 虚拟列表会卸载旧消息，用回答内容生成稳定标识，滚动回来后仍能认出勾选状态
    function answerKey(content) {
        return hashText((content.textContent || '').replace(/\s+/g, ' ').trim());
    }

    function createSelBtn() {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = SEL_BTN_CLASS;
        btn.title = '勾选这条回答，多选后可一起发送到思源';
        btn.innerHTML = '<span class="ds-sy-sel-box"></span><span class="ds-sy-sel-label">选择</span>';
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleSelect(btn);
        });
        return btn;
    }

    function syncSelBtn(btn) {
        const on = selected.has(btn.dataset.key || '');
        btn.classList.toggle('is-selected', on);
        const lbl = btn.querySelector('.ds-sy-sel-label');
        const box = btn.querySelector('.ds-sy-sel-box');
        if (lbl) lbl.textContent = on ? '已选' : '选择';
        if (box) box.textContent = on ? '✓' : '';
    }

    function toggleSelect(btn) {
        if (fullSelectRunning) return;
        const key = btn.dataset.key;
        if (!key) return;
        fullSelectCount = 0;
        if (selected.has(key)) {
            selected.delete(key);
        } else {
            const content = findContentForButton(btn);
            if (!content) { showToast('ⓘ 未找到回答内容', 2000); return; }
            const built = buildSiyuanMarkdown(content);
            if (built.empty) { showToast('ⓘ 未获取到回答内容，请刷新页面后重试', 2200); return; }
            if (selected.size === 0) selSeq = 0;
            selected.set(key, { key, text: built.text, title: built.title, order: ++selSeq });
        }
        syncSelBtn(btn);
        updateMultiUI();
    }

    function syncAllSelBtns() {
        document.querySelectorAll('.' + SEL_BTN_CLASS).forEach(syncSelBtn);
    }

    function getMountedSelBtns() {
        return [...document.querySelectorAll('.' + SEL_BTN_CLASS)].filter(btn => btn.isConnected && btn.dataset.key);
    }

    // DeepSeek 用虚拟列表渲染长对话，未滚到的历史回答不在 DOM 里。
    // 全选时先滚到顶部，再逐步向下滚动把整段对话的回答都收集起来，最后恢复原来的滚动位置。
    function findChatScroller() {
        const list = [...document.querySelectorAll('.ds-virtual-list.ds-scroll-area')];
        return list.find(el => el.scrollHeight > el.clientHeight + 10) || list[0] || null;
    }

    async function toggleSelectAll() {
        if (fullSelectRunning) return;
        // 已经全选过：再点一次取消全部勾选
        if (fullSelectCount > 0 && selected.size >= fullSelectCount) {
            selected.clear();
            selSeq = 0;
            fullSelectCount = 0;
            showToast('已取消全选', 1400);
            syncAllSelBtns();
            updateMultiUI();
            return;
        }

        const sc = findChatScroller();
        if (!sc) {
            // 找不到虚拟滚动容器时退回到当前已挂载的回答
            const btns = getMountedSelBtns();
            if (!btns.length) { showToast('ⓘ 未找到可选择的回答', 2000); return; }
            if (selected.size === 0) selSeq = 0;
            for (const btn of btns) {
                const key = btn.dataset.key;
                if (!key || selected.has(key)) continue;
                const content = findContentForButton(btn);
                if (!content) continue;
                const built = buildSiyuanMarkdown(content);
                if (built.empty) continue;
                selected.set(key, { key, text: built.text, title: built.title, order: ++selSeq });
            }
            fullSelectCount = selected.size;
            showToast('已全选 ' + selected.size + ' 条回答', 1600);
            syncAllSelBtns();
            updateMultiUI();
            return;
        }

        const runId = ++fullSelectRunId;
        fullSelectRunning = true;
        fullSelectProgress = 0;
        fullSelectCount = 0;
        updateMultiUI();
        showToast('正在加载当前对话的全部回答，请稍候…', 1800);

        const origTop = sc.scrollTop;
        const prevBehavior = sc.style.scrollBehavior;
        const found = new Map(); // key -> { key, text, title }，按从上到下的顺序收集
        const collect = () => {
            let added = 0;
            document.querySelectorAll('.ds-assistant-message-main-content').forEach(content => {
                // 跳过嵌套在其他回答内容里的节点，避免重复
                if (content.parentElement && content.parentElement.closest('.ds-assistant-message-main-content')) return;
                const key = answerKey(content);
                if (found.has(key)) return;
                const built = buildSiyuanMarkdown(content);
                if (built.empty) return;
                found.set(key, { key, text: built.text, title: built.title });
                added++;
            });
            if (added) fullSelectProgress = found.size;
            return added;
        };

        try {
            sc.style.scrollBehavior = 'auto';
            sc.scrollTop = 0;
            await sleep(450);
            if (runId !== fullSelectRunId) return;
            collect();
            fullSelectProgress = found.size;
            updateMultiUI();

            let steps = 0;
            const MAX_STEPS = 200;
            while (steps < MAX_STEPS) {
                if (runId !== fullSelectRunId) return;
                const prev = sc.scrollTop;
                const maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
                const next = Math.min(maxTop, prev + Math.max(260, sc.clientHeight * 0.85));
                if (next > prev + 1) {
                    sc.scrollTop = next;
                    await sleep(280);
                    if (runId !== fullSelectRunId) return;
                    collect();
                    fullSelectProgress = found.size;
                    updateMultiUI();
                } else {
                    // 已经在底部
                    await sleep(300);
                    if (runId !== fullSelectRunId) return;
                }
                steps++;
                const atBottom = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4;
                if (atBottom) {
                    const before = found.size;
                    await sleep(550);
                    if (runId !== fullSelectRunId) return;
                    collect();
                    fullSelectProgress = found.size;
                    updateMultiUI();
                    // 底部稳定且没有新回答出现，说明整个对话已经加载完
                    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4 && found.size === before) break;
                }
            }
            collect();
            if (!found.size) { showToast('ⓘ 未找到可选择的回答', 2000); return; }

            selected.clear();
            selSeq = 0;
            for (const item of found.values()) selected.set(item.key, Object.assign({}, item, { order: ++selSeq }));
            fullSelectCount = selected.size;
            showToast('已全选 ' + selected.size + ' 条回答', 1800);
        } finally {
            if (sc.isConnected) {
                try {
                    sc.style.scrollBehavior = 'auto';
                    sc.scrollTop = Math.min(origTop, Math.max(0, sc.scrollHeight - sc.clientHeight));
                } catch (e) {}
                if (prevBehavior) sc.style.scrollBehavior = prevBehavior;
                else sc.style.removeProperty('scroll-behavior');
            }
            fullSelectRunning = false;
            fullSelectProgress = 0;
            await sleep(260);
            scan();
            syncAllSelBtns();
            updateMultiUI();
        }
    }

    function setMultiMode(on) {
        multiMode = !!on;
        if (!multiMode) {
            fullSelectRunId++;
            selected.clear(); selSeq = 0; fullSelectCount = 0;
        }
        if (document.body) document.body.classList.toggle('ds-sy-multi-on', multiMode);
        updateMultiUI();
        scan();
    }

    function ensureMultiToolbar() {
        let bar = document.getElementById(TOOLBAR_ID);
        if (bar) return bar;
        bar = document.createElement('div');
        bar.id = TOOLBAR_ID;
        bar.innerHTML = `
            <button type="button" class="ds-sy-multi-toggle" title="多选多条回答一起发送到思源">多选</button>
            <div class="ds-sy-multi-panel">
                <span class="ds-sy-multi-count">已选 0 条</span>
                <button type="button" class="ds-sy-multi-selectall" title="一键全选当前对话的全部回答">全选</button>
                <button type="button" class="ds-sy-multi-send">发送到思源</button>
                <button type="button" class="ds-sy-multi-clear">清空</button>
                <button type="button" class="ds-sy-multi-exit">退出</button>
            </div>`;
        bar.addEventListener('click', (e) => e.stopPropagation());
        bar.querySelector('.ds-sy-multi-toggle').onclick = () => setMultiMode(true);
        bar.querySelector('.ds-sy-multi-selectall').onclick = () => toggleSelectAll();
        bar.querySelector('.ds-sy-multi-clear').onclick = () => {
            if (fullSelectRunning) fullSelectRunId++;
            selected.clear(); selSeq = 0; fullSelectCount = 0; syncAllSelBtns(); updateMultiUI();
        };
        bar.querySelector('.ds-sy-multi-exit').onclick = () => setMultiMode(false);
        bar.querySelector('.ds-sy-multi-send').onclick = () => sendSelectedToSiyuan();
        document.body.appendChild(bar);
        return bar;
    }

    function updateMultiUI() {
        const bar = document.getElementById(TOOLBAR_ID);
        if (!bar) return;
        bar.classList.toggle('is-active', multiMode);
        const cnt = bar.querySelector('.ds-sy-multi-count');
        const send = bar.querySelector('.ds-sy-multi-send');
        const allBtn = bar.querySelector('.ds-sy-multi-selectall');
        const clearBtn = bar.querySelector('.ds-sy-multi-clear');
        if (fullSelectRunning) {
            if (cnt) cnt.textContent = '正在全选… 已找到 ' + fullSelectProgress + ' 条';
            if (send) send.disabled = true;
            if (allBtn) {
                allBtn.disabled = true;
                allBtn.textContent = '收集中…';
                allBtn.title = '正在滚动加载当前对话的全部回答';
            }
            if (clearBtn) clearBtn.disabled = true;
            return;
        }
        if (cnt) cnt.textContent = '已选 ' + selected.size + ' 条';
        if (send) send.disabled = selected.size === 0 || send.dataset.busy === '1';
        if (allBtn) {
            allBtn.disabled = false;
            const allOn = fullSelectCount > 0 && selected.size >= fullSelectCount;
            allBtn.textContent = allOn ? '取消全选' : '全选';
            allBtn.title = allOn ? '取消当前所有勾选' : '一键全选当前对话的全部回答（会自动加载未显示的历史回答）';
        }
        if (clearBtn) clearBtn.disabled = false;
    }

    // 切换到别的 DeepSeek 对话时清空当前勾选，避免把上个对话的回答发到新对话
    function resetForNewChat() {
        const key = syChatKey();
        if (!lastChatKey) { lastChatKey = key; return; }
        if (key === lastChatKey) return;
        lastChatKey = key;
        fullSelectRunId++;
        selected.clear(); selSeq = 0; multiMode = false; fullSelectCount = 0;
        if (document.body) document.body.classList.remove('ds-sy-multi-on');
        updateMultiUI();
    }

    async function sendSelectedToSiyuan() {
        if (fullSelectRunning) return;
        const bar = document.getElementById(TOOLBAR_ID);
        const sendBtn = bar && bar.querySelector('.ds-sy-multi-send');
        if (!selected.size) { showToast('ⓘ 请先勾选要发送的回答', 2000); return; }
        if (sendBtn && sendBtn.dataset.busy === '1') return;

        const cfg = syCfgLoad();
        if (!cfg.token || !cfg.notebook) {
            openSiyuanSettings(cfg.token ? '请先选择要保存到的笔记本' : '首次使用请填写思源 API token');
            return;
        }

        const items = [...selected.values()].sort((a, b) => a.order - b.order);
        const built = {
            text: items.map(i => i.text).join('\n\n---\n\n'),
            empty: false,
            title: items[0].title || getChatTitle(),
        };
        if (sendBtn) { sendBtn.dataset.busy = '1'; sendBtn.textContent = '发送中…'; updateMultiUI(); }
        try {
            const res = await sendToSiyuan(built, cfg);
            const n = items.length;
            selected.clear(); selSeq = 0; multiMode = false; fullSelectCount = 0;
            if (document.body) document.body.classList.remove('ds-sy-multi-on');
            syncAllSelBtns();
            showToast((res.appended ? '已追加到思源：' : '已保存到思源：') + res.path + '（共 ' + n + ' 条）', 2600);
        } catch (err) {
            console.log('[DeepSeek→思源]', err);
            showToast('ⓘ ' + syErrMsg(err), 2600);
        } finally {
            if (sendBtn) { sendBtn.dataset.busy = '0'; sendBtn.textContent = '发送到思源'; }
            updateMultiUI();
        }
    }

    function scan() {
        if (!document.body) return;
        resetForNewChat();
        ensureMultiToolbar();
        let hasAnswer = false;
        document.querySelectorAll('.ds-assistant-message-main-content').forEach(content => {
            hasAnswer = true;
            const msgEl = content.closest('.ds-message');
            if (!msgEl) return;
            const bar = findActionBar(msgEl);
            if (!bar) return;
            if (!bar.querySelector('.' + BTN_CLASS)) bar.appendChild(createBtn());
            let selBtn = bar.querySelector('.' + SEL_BTN_CLASS);
            if (!selBtn && multiMode) {
                selBtn = createSelBtn();
                bar.appendChild(selBtn);
            }
            if (selBtn) {
                const key = answerKey(content);
                if (selBtn.dataset.key !== key) {
                    selBtn.dataset.key = key;
                    syncSelBtn(selBtn);
                }
            }
        });
        const tb = document.getElementById(TOOLBAR_ID);
        if (tb) tb.style.display = (hasAnswer || multiMode) ? 'flex' : 'none';
        updateMultiUI();
    }

    // ==================== 页面初始化 ====================
    let scanTimer = null;
    function scheduleScan() {
        if (scanTimer) return;
        scanTimer = setTimeout(() => { scanTimer = null; scan(); }, 200);
    }

    function init() {
        injectStyle();
        scan();
        // DeepSeek 是虚拟列表 + 流式输出，消息节点会反复增删，持续补按钮
        const mo = new MutationObserver(scheduleScan);
        mo.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('scroll', scheduleScan, true);
        setInterval(scan, 2000);

        if (typeof GM_registerMenuCommand === 'function') {
            try { GM_registerMenuCommand('思源同步设置', () => openSiyuanSettings()); } catch (e) {}
        }
        console.log('DeepSeek→思源 脚本已加载');
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();