const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const net = require("net");
const childProcess = require("child_process");
const WebSocket = require("ws");

class BrowserBridge {
    constructor() { this.proc = null; this.port = 0; this.socket = null; this.nextId = 0; this.pending = new Map(); this.targetId = null; this.cancelled = false; }
    cancel() {
        this.cancelled = true;
        this.pending.forEach(item => item.reject(this.cancelError()));
        this.pending.clear();
        if (this.socket) { try { this.socket.close(); } catch (_) {} this.socket = null; }
    }
    resetCancel() { this.cancelled = false; }
    cancelError() { const error = new Error("Task cancelled"); error.cancelled = true; return error; }
    throwIfCancelled() { if (this.cancelled) throw this.cancelError(); }
    sleep(ms) {
        return new Promise((resolve, reject) => {
            let watch;
            const timer = setTimeout(() => { clearInterval(watch); resolve(); }, ms);
            watch = setInterval(() => {
                if (!this.cancelled) return;
                clearTimeout(timer); clearInterval(watch); reject(this.cancelError());
            }, 80);
        });
    }
    async waitForPage(timeoutMs = 12000) {
        const started = Date.now();
        let snapshot = null;
        while (Date.now() - started < timeoutMs) {
            this.throwIfCancelled();
            try {
                const { value } = await this.evaluate("({ready:document.readyState,url:location.href,title:document.title})");
                snapshot = value;
                if (value && (value.ready === "complete" || value.ready === "interactive")) {
                    await this.sleep(180);
                    const again = await this.evaluate("document.readyState");
                    if (again.value === "complete" || again.value === "interactive") return value;
                }
            } catch (error) { if (error.cancelled) throw error; }
            await this.sleep(250);
        }
        return snapshot || { timedOut: true };
    }
    async waitForCondition(expression, timeoutMs = 8000) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
            this.throwIfCancelled();
            try {
                const { value } = await this.evaluate(expression);
                if (value) return value;
            } catch (error) { if (error.cancelled) throw error; }
            await this.sleep(250);
        }
        return null;
    }
    request(pathname) {
        return new Promise((resolve, reject) => {
            const req = http.get({ hostname: "127.0.0.1", port: this.port, path: pathname, timeout: 1800 }, res => {
                let raw = ""; res.setEncoding("utf8"); res.on("data", chunk => raw += chunk);
                res.on("end", () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
            });
            req.on("timeout", () => req.destroy(new Error("Browser connection timed out")));
            req.on("error", reject);
        });
    }
    async freePort() {
        return new Promise((resolve, reject) => {
            const server = net.createServer();
            server.once("error", reject);
            server.listen(0, "127.0.0.1", () => { const port = server.address().port; server.close(() => resolve(port)); });
        });
    }
    chromePath() {
        if (process.platform === "win32") {
            const candidates = [
                path.join(process.env.PROGRAMFILES || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
                path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
                path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe")
            ];
            return candidates.find(file => file && fs.existsSync(file));
        }
        if (process.platform === "darwin") {
            const candidates = [
                "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                "/Applications/Chromium.app/Contents/MacOS/Chromium"
            ];
            return candidates.find(file => fs.existsSync(file));
        }
        const which = require("which");
        for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome", "brave-browser"]) {
            const found = which.sync(name, { nothrow: true });
            if (found) return found;
        }
        return null;
    }
    async start() {
        if (this.proc && !this.proc.killed) {
            try { await this.request("/json/version"); return "Bat-os browser is already connected."; } catch (_) {}
        }
        const exe = this.chromePath();
        if (!exe) throw new Error("Google Chrome or Chromium was not found on this system.");
        this.port = await this.freePort();
        const profileRoot = process.env.APPDATA || process.env.XDG_CONFIG_HOME || (process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support") : path.join(os.homedir(), ".config"));
        const profile = path.join(profileRoot, "Bat-os", "browser-profile");
        fs.mkdirSync(profile, { recursive: true });
        this.proc = childProcess.spawn(exe, [`--remote-debugging-port=${this.port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { detached: true, stdio: "ignore", windowsHide: true });
        this.proc.unref();
        for (let i = 0; i < 30; i++) {
            this.throwIfCancelled();
            try { await this.request("/json/version"); return "Started a separate Bat-os Chrome profile. Sign into websites in that window if needed; your normal Chrome profile was not attached."; }
            catch (error) { if (error.cancelled) throw error; await this.sleep(300); }
        }
        throw new Error("Chrome launched but its local control endpoint did not become ready.");
    }
    async ensure() {
        if (!this.port) return this.start();
        try { await this.request("/json/version"); return ""; } catch (_) { this.port = 0; return this.start(); }
    }
    async command(method, params = {}) {
        this.throwIfCancelled();
        const status = await this.ensure();
        const targets = await this.request("/json/list");
        let target = targets.find(t => t.type === "page" && t.id === this.targetId) || targets.find(t => t.type === "page");
        if (!target) target = await this.request("/json/new?about:blank");
        this.targetId = target.id;
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
            this.socket = new WebSocket(target.webSocketDebuggerUrl);
            await new Promise((resolve, reject) => { this.socket.once("open", resolve); this.socket.once("error", reject); });
            this.socket.on("message", raw => {
                let event; try { event = JSON.parse(raw); } catch (_) { return; }
                if (event.id && this.pending.has(event.id)) { const p = this.pending.get(event.id); this.pending.delete(event.id); event.error ? p.reject(new Error(event.error.message)) : p.resolve(event.result || {}); }
            });
            this.socket.on("close", () => { this.socket = null; });
        }
        const id = ++this.nextId;
        const result = await new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.socket.send(JSON.stringify({ id, method, params }));
            setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("Browser action timed out")); } }, 12000);
        });
        return { result, status };
    }
    async evaluate(expression) {
        this.throwIfCancelled();
        const { result, status } = await this.command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
        if (result.exceptionDetails) throw new Error("The browser could not complete that page action.");
        return { value: result.result && result.result.value, status };
    }
    async navigate(rawUrl) {
        let url; try { url = new URL(rawUrl); } catch (_) { throw new Error("Enter a valid public website address."); }
        if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.hostname === "localhost" || url.hostname.endsWith(".local")) throw new Error("Bat-os only navigates to public HTTP or HTTPS websites.");
        await this.command("Page.navigate", { url: url.href });
        await this.waitForPage();
        return `Navigated the Bat-os browser to ${url.hostname}.`;
    }
    async openTabs(urls) {
        const status = await this.ensure();
        const version = await this.request("/json/version");
        const socket = new WebSocket(version.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
        let id = 0;
        const created = [];
        try {
            for (const rawUrl of urls.slice(0, 6)) {
                let url;
                try { url = new URL(rawUrl); } catch (_) { throw new Error("A study tab URL was invalid."); }
                if (!["http:", "https:"].includes(url.protocol)) throw new Error("Study tabs must use public HTTP or HTTPS pages.");
                const commandId = ++id;
                const result = await new Promise((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error("Timed out opening a study tab.")), 10000);
                    const handler = raw => {
                        let event; try { event = JSON.parse(raw); } catch (_) { return; }
                        if (event.id !== commandId) return;
                        clearTimeout(timer); socket.off("message", handler);
                        event.error ? reject(new Error(event.error.message)) : resolve(event.result || {});
                    };
                    socket.on("message", handler);
                    socket.send(JSON.stringify({ id: commandId, method: "Target.createTarget", params: { url: url.href } }));
                });
                created.push({ id: result.targetId, url: url.href });
            }
        } finally { socket.close(); }
        if (created.length) {
            this.targetId = created[created.length - 1].id;
            if (this.socket) { this.socket.close(); this.socket = null; }
        }
        return { status, tabs: created };
    }
    async readPage() {
        const { value, status } = await this.evaluate(`(() => {
            const visible = e => {const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'};
            const label = e => {const linked=e.labels?[...e.labels].map(x=>x.innerText.trim()).filter(Boolean).join(' '):'';const refs=(e.getAttribute('aria-labelledby')||'').split(/\\s+/).map(id=>document.getElementById(id)?.innerText?.trim()).filter(Boolean).join(' ');return (e.getAttribute('aria-label')||refs||linked||e.getAttribute('title')||e.getAttribute('placeholder')||e.innerText||'').trim().replace(/\\s+/g,' ').slice(0,140)};
            const selector='a[href],button,input:not([type="password"]),textarea,select,[role="button"],[role="link"],[role="searchbox"],[role="textbox"],[contenteditable="true"]';
            const controls=[...document.querySelectorAll(selector)].filter(visible).map(e=>({role:e.getAttribute('role')||(e.tagName==='A'?'link':e.tagName==='BUTTON'?'button':e.tagName==='SELECT'?'combobox':e.tagName==='TEXTAREA'?'textbox':e.tagName==='INPUT'?'input':e.isContentEditable?'textbox':e.tagName.toLowerCase()),label:label(e),placeholder:e.getAttribute('placeholder')||'',disabled:!!e.disabled})).filter(x=>x.label||x.placeholder).slice(0,40);
            const links=[...document.querySelectorAll('a[href]')].filter(a=>visible(a)&&a.innerText.trim()).slice(0,30).map(a=>({text:a.innerText.trim().replace(/\\s+/g,' ').slice(0,120),href:a.href}));
            return {title:document.title,url:location.href,text:(document.body?.innerText||'').slice(0,7000),links,controls};
        })()`);
        return { value, status };
    }
    async previewTarget(kind, label, onPreview = () => {}) {
        const encoded = JSON.stringify(String(label || '').trim().slice(0, 160));
        const safeKind = ['search', 'url', 'control'].includes(kind) ? kind : 'link';
        const expectedUrl = JSON.stringify(String(label || '').trim().slice(0, 1000));
        const { value, status } = await this.evaluate(`(() => {
            const kind=${JSON.stringify(safeKind)},q=${encoded}.toLowerCase(),expectedUrl=${expectedUrl};
            const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&!e.disabled};
            const accessible=e=>(e.getAttribute('aria-label')||e.getAttribute('placeholder')||e.getAttribute('title')||e.innerText||'').trim().replace(/\\s+/g,' ').slice(0,140);
            const candidates=kind==='url'
                ? [...document.querySelectorAll('a[href]')].filter(e=>visible(e)&&e.href===expectedUrl)
                : kind==='control'
                ? [...document.querySelectorAll('button,[role="button"]')].filter(e=>visible(e)&&accessible(e).toLowerCase()===q)
                : kind==='link'
                ? [...document.querySelectorAll('a[href]')].filter(e=>visible(e)&&(accessible(e).toLowerCase()===q||e.innerText.trim().replace(/\\s+/g,' ').slice(0,160).toLowerCase()===q))
                : [...document.querySelectorAll('input:not([type="password"]),textarea,[role="searchbox"]')].filter(e=>visible(e)&&((e.type==='search')||/search/i.test([e.getAttribute('aria-label'),e.getAttribute('placeholder'),e.name,e.id,e.getAttribute('role')].join(' '))));
            if(kind==='url'&&candidates.length>1)candidates.splice(1);
            if(candidates.length!==1)return {count:candidates.length};
            const target=candidates[0],role=target.getAttribute('role')||(target.tagName==='A'?'link':target.tagName==='TEXTAREA'?'textbox':target.tagName.toLowerCase());
            const targetLabel=accessible(target)||target.name||target.id||role;
            target.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
            const r=target.getBoundingClientRect();
            target.classList.add('__batos_target_highlight');
            let style=document.getElementById('__batos_target_style');
            if(!style){style=document.createElement('style');style.id='__batos_target_style';style.textContent='.__batos_target_highlight{outline:2px solid #60f5ff!important;outline-offset:4px!important;box-shadow:0 0 0 6px rgba(96,245,255,.14),0 0 24px rgba(96,245,255,.6)!important;animation:__batos_target_pulse .65s ease-in-out 2!important}@keyframes __batos_target_pulse{50%{filter:brightness(1.5)}}';document.documentElement.appendChild(style)}
            const marker=document.createElement('div');marker.id='__batos_target_marker';marker.textContent='BAT-OS TARGET LOCK  /  '+role.toUpperCase()+'  /  '+targetLabel;
            Object.assign(marker.style,{position:'fixed',left:Math.max(8,Math.min(innerWidth-360,r.left))+'px',top:Math.max(8,r.top>42?r.top-34:Math.min(innerHeight-34,r.bottom+8))+'px',zIndex:'2147483647',padding:'7px 10px',maxWidth:'340px',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',pointerEvents:'none',color:'#b8fbff',background:'rgba(2,16,21,.96)',border:'1px solid rgba(96,245,255,.85)',boxShadow:'0 0 18px rgba(60,232,255,.35)',font:'600 11px Consolas,monospace',letterSpacing:'1px'});
            document.getElementById('__batos_target_marker')?.remove();document.documentElement.appendChild(marker);
            setTimeout(()=>{target.classList.remove('__batos_target_highlight');marker.remove()},1800);
            return {count:1,role,label:targetLabel,tag:target.tagName.toLowerCase()};
        })()`);
        if (value?.count === 1) onPreview(value);
        return { value, status };
    }
    async clickLink(label, onPreview = () => {}) {
        const encoded = JSON.stringify(String(label).trim().slice(0,160).toLowerCase());
        const preview = await this.previewTarget('link', label, onPreview);
        if (!preview.value || preview.value.count !== 1) return { value: preview.value?.count === 0 ? "No visible link matched that exact label." : "Several visible links match; use a more specific label.", status: preview.status };
        await this.sleep(400);
        const { value, status } = await this.evaluate(`(() => {const q=${encoded};const name=x=>(x.getAttribute('aria-label')||x.getAttribute('title')||x.innerText||'').trim().replace(/\\s+/g,' ').slice(0,160).toLowerCase();const a=[...document.querySelectorAll('a[href]')].filter(x=>x.getClientRects().length&&(name(x)===q||x.innerText.trim().replace(/\\s+/g,' ').slice(0,160).toLowerCase()===q));if(a.length!==1)return {count:a.length};const text=a[0].innerText.trim().replace(/\\s+/g,' ').slice(0,100);a[0].click();return {count:1,url:a[0].href,text}})()`);
        if (!value || value.count !== 1) return { value: value && value.count === 0 ? "No visible link matched that exact label." : "Several visible links match; use a more specific label." , status };
        await this.waitForPage();
        return { value: `Clicked “${value.text}” and opened ${value.url}.`, status };
    }
    async clickLinkByUrl(rawUrl, onPreview = () => {}) {
        let expected; try { expected = new URL(rawUrl); } catch (_) { return { value: "The selected result URL was invalid.", status: "" }; }
        if (expected.protocol !== "https:" || !/(^|\.)youtube\.com$/.test(expected.hostname)) return { value: "The selected result is not a public YouTube video.", status: "" };
        const preview = await this.previewTarget("url", expected.href, onPreview);
        if (preview.value?.count !== 1) return { value: "The selected YouTube result was no longer visible.", status: preview.status };
        await this.sleep(400);
        const encoded = JSON.stringify(expected.href);
        const { value, status } = await this.evaluate(`(() => {const a=[...document.querySelectorAll('a[href]')].filter(x=>x.getClientRects().length&&x.href===${encoded});if(!a.length)return {count:0};a[0].click();return {count:1,url:a[0].href}})()`);
        if (value?.count !== 1) return { value: "The selected YouTube result changed before it could open.", status };
        await this.waitForPage();
        return { value: `Opened the selected YouTube video ${value.url}.`, status };
    }
    async clickControl(label, onPreview = () => {}) {
        const expected = String(label || "").trim().slice(0, 140);
        const preview = await this.previewTarget("control", expected, onPreview);
        if (preview.value?.count !== 1) return { value: "No unique visible button matched that exact label.", status: preview.status };
        await this.sleep(400);
        const encoded = JSON.stringify(expected.toLowerCase());
        const { value, status } = await this.evaluate(`(() => {const name=e=>(e.getAttribute('aria-label')||e.getAttribute('title')||e.innerText||'').trim().replace(/\\s+/g,' ').slice(0,140).toLowerCase();const a=[...document.querySelectorAll('button,[role="button"]')].filter(x=>x.getClientRects().length&&!x.disabled&&name(x)===${encoded});if(a.length!==1)return {count:a.length};a[0].click();return {count:1}})()`);
        if (value?.count !== 1) return { value: "The visible button changed before it could be activated.", status };
        await this.waitForPage(8000);
        return { value: `Activated the visible “${expected}” button.`, status };
    }
    async typeSearch(query, onPreview = () => {}) {
        const text = JSON.stringify(String(query).slice(0,250));
        const preview = await this.previewTarget('search', 'search field', onPreview);
        if (!preview.value || preview.value.count !== 1) return { value: preview.value?.count === 0 ? "No visible search field found." : "Several search fields found; I did not guess which one to use.", status: preview.status };
        await this.sleep(400);
        const { value, status } = await this.evaluate(`(() => {const e=[...document.querySelectorAll('input:not([type="password"]),textarea,[role="searchbox"]')].filter(x=>x.getClientRects().length&&!x.disabled&&((x.type==='search')||/search/i.test([x.getAttribute('aria-label'),x.getAttribute('placeholder'),x.name,x.id,x.getAttribute('role')].join(' '))));if(e.length!==1)return {count:e.length};const x=e[0];x.focus();const setter=Object.getOwnPropertyDescriptor(x.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set;if(setter)setter.call(x,${text});else x.value=${text};x.dispatchEvent(new Event('input',{bubbles:true}));x.dispatchEvent(new Event('change',{bubbles:true}));return {count:1,tag:x.tagName}})()`);
        if (!value || value.count !== 1) return { value: value && value.count === 0 ? "No visible search field found." : "Several search fields found; I did not guess which one to use.", status };
        await this.command("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await this.command("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await this.waitForPage();
        return { value: `Entered the requested query in the page's search field and submitted the search.`, status };
    }
}
module.exports = { BrowserBridge };
