// dsh-github-trending — Client half (hand-written web plugin bundle).
//
// Module-table format mirrors a tsdown client bundle: a factory registered via
// window.__ModuleLoader__.load; the only module dependency is `react`, a
// platform seed word. Mounted through the root-scoped `shell.overlay` slot it
// renders a draggable floating card:
//
//   closed     a small 🔥 bubble (click to open)
//   collapsed  a mini card that carousels through the top 10 (click to expand)
//   expanded   the full leaderboard with date picker and refresh
//   detail     stats + description + README excerpt for one repository
//
// Default data view is the most recent completed day (yesterday when a
// snapshot exists); "今日实时" is available from the date picker.
window.__ModuleLoader__.load({
  id: "dsh-github-trending",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require("react");
    const { useState, useEffect, useRef } = React;

    function el(type, props) {
      const children = Array.prototype.slice.call(arguments, 2);
      return React.createElement(type, props, ...children);
    }

    // ---------------------------------------------------------------- helpers
    function errText(error) {
      if (error === null || error === undefined) return "unknown error";
      if (typeof error === "object" && error.message !== undefined) return String(error.message);
      return String(error);
    }

    async function api(path) {
      const res = await fetch(path, { method: "GET" });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      if (!res.ok || data === null) {
        throw new Error((data && data.error) || `HTTP ${res.status}`);
      }
      return data;
    }

    function fmtInt(value) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
      return Math.round(Number(value)).toLocaleString("en-US");
    }

    function fmtK(value) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
      const n = Number(value);
      if (n >= 10000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
      if (n >= 1000) return (n / 1000).toFixed(2).replace(/0$/, "").replace(/\.$/, "") + "k";
      return String(Math.round(n));
    }

    function dateChip(date) {
      return typeof date === "string" && date.length === 10 ? date.slice(5) : (date ?? "—");
    }

    function clamp(value, min, max) {
      return Math.min(Math.max(value, min), max);
    }

    function decodeReadmeEntities(value) {
      return String(value ?? "")
        .replace(/&nbsp;/gi, " ")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&amp;/gi, "&")
        .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
        .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)));
    }

    function normalizeReadmeHtml(html) {
      let source = String(html ?? "").replace(/\r\n?/g, "\n");
      const codeBlocks = [];
      const stashCode = (body) => {
        const token = `READMECODETOKEN${codeBlocks.length}ENDTOKEN`;
        codeBlocks.push(decodeReadmeEntities(String(body).replace(/<[^>]+>/g, "")).trim());
        return `\n${token}\n`;
      };

      source = source.replace(/<!--[^]*?-->/g, "");
      source = source.replace(/<pre\b[^>]*>\s*(?:<code\b[^>]*>)?([^]*?)(?:<\/code>\s*)?<\/pre>/gi, (_all, body) => stashCode(body));
      source = source.replace(/<(script|style|svg|picture|iframe|object)\b[^>]*>[^]*?<\/\1\s*>/gi, "");
      source = source.replace(/<(script|style|svg|picture|iframe|object)\b[^>]*\/?>/gi, "");
      source = source.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([^]*?)<\/a\s*>/gi, (_all, href, body) => {
        const label = decodeReadmeEntities(String(body).replace(/<[^>]+>/g, "")).trim();
        const target = decodeReadmeEntities(href).trim();
        return /^https?:\/\//i.test(target) ? `[${label || target}](${target})` : label;
      });
      source = source.replace(/<img\b[^>]*alt=["']([^"']*)["'][^>]*\/?>/gi, (_all, alt) => decodeReadmeEntities(alt));
      source = source.replace(/<img\b[^>]*\/?>/gi, "");
      source = source.replace(/<h([1-6])\b[^>]*>([^]*?)<\/h\1\s*>/gi, (_all, level, body) =>
        `\n${"#".repeat(Math.min(Number(level), 3))} ${body.trim()}\n`);
      source = source.replace(/<(strong|b)\b[^>]*>([^]*?)<\/\1\s*>/gi, "**$2**");
      source = source.replace(/<(em|i)\b[^>]*>([^]*?)<\/\1\s*>/gi, "*$2*");
      source = source.replace(/<code\b[^>]*>([^]*?)<\/code\s*>/gi, (_all, body) => `\`${decodeReadmeEntities(body).replace(/`/g, "'")}\``);
      source = source.replace(/<br\b[^>]*\/?>/gi, "\n");
      source = source.replace(/<li\b[^>]*>([^]*?)<\/li\s*>/gi, "\n- $1");
      source = source.replace(/<(?:td|th)\b[^>]*>([^]*?)<\/(?:td|th)\s*>/gi, "$1 | ");
      source = source.replace(/<\/tr\s*>/gi, "\n").replace(/<tr\b[^>]*>/gi, "");
      source = source.replace(/<\/(?:p|div|section|article|details|summary|table|thead|tbody|ul|ol)\s*>/gi, "\n");
      source = source.replace(/<(?:p|div|section|article|details|summary|table|thead|tbody|ul|ol)\b[^>]*>/gi, "\n");
      source = source.replace(/<[^>]+>/g, "");
      source = decodeReadmeEntities(source);
      source = source.replace(/READMECODETOKEN(\d+)ENDTOKEN/g, (_all, index) => `\n\`\`\`\n${codeBlocks[Number(index)] ?? ""}\n\`\`\`\n`);
      return source
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n[ \t]+/g, "\n")
        .replace(/[ \t]*\|[ \t]*/g, " | ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
    function parseReadmeMarkdown(markdown) {
      const lines = normalizeReadmeHtml(markdown).split("\n");
      const blocks = [];
      const paragraph = [];
      const flushParagraph = () => {
        const text = paragraph.join(" ").trim();
        if (text.length > 0) blocks.push({ type: "paragraph", text });
        paragraph.length = 0;
      };
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fence = line.match(/^\s*```([\w.+-]*)\s*$/);
        if (fence !== null) {
          flushParagraph();
          const code = [];
          while (++i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i]);
          blocks.push({ type: "code", language: fence[1] || "", text: code.join("\n") });
          continue;
        }
        const heading = line.match(/^(#{1,3})\s+(.+)$/);
        if (heading !== null) {
          flushParagraph();
          blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
          continue;
        }
        const listItem = line.match(/^\s*[-*+]\s+(.+)$/);
        if (listItem !== null) {
          flushParagraph();
          const items = [listItem[1].trim()];
          while (i + 1 < lines.length) {
            const next = lines[i + 1].match(/^\s*[-*+]\s+(.+)$/);
            if (next === null) break;
            items.push(next[1].trim());
            i++;
          }
          blocks.push({ type: "list", items });
          continue;
        }
        const quote = line.match(/^>\s?(.*)$/);
        if (quote !== null) {
          flushParagraph();
          const quoted = [quote[1].trim()];
          while (i + 1 < lines.length) {
            const next = lines[i + 1].match(/^>\s?(.*)$/);
            if (next === null) break;
            quoted.push(next[1].trim());
            i++;
          }
          blocks.push({ type: "quote", text: quoted.join(" ").trim() });
          continue;
        }
        if (line.trim().length === 0) {
          flushParagraph();
          continue;
        }
        paragraph.push(line.trim());
      }
      flushParagraph();
      return blocks;
    }

    function renderInlineMarkdown(text, keyPrefix) {
      const source = String(text ?? "");
      const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g;
      const nodes = [];
      let last = 0;
      let index = 0;
      for (const match of source.matchAll(pattern)) {
        if (match.index > last) nodes.push(source.slice(last, match.index));
        const token = match[0];
        const key = `${keyPrefix}-${index++}`;
        if (token.startsWith("`")) nodes.push(el("code", { key }, token.slice(1, -1)));
        else if (token.startsWith("**")) nodes.push(el("strong", { key }, token.slice(2, -2)));
        else if (token.startsWith("*")) nodes.push(el("em", { key }, token.slice(1, -1)));
        else {
          const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
          nodes.push(link === null ? token : el("a", { key, href: link[2], target: "_blank", rel: "noreferrer" }, link[1]));
        }
        last = match.index + token.length;
      }
      if (last < source.length) nodes.push(source.slice(last));
      return nodes;
    }

    function renderReadmeMarkdown(markdown, truncated) {
      const children = parseReadmeMarkdown(markdown).map((block, index) => {
        const key = `md-${index}`;
        if (block.type === "heading") return el(`h${block.level}`, { key }, ...renderInlineMarkdown(block.text, key));
        if (block.type === "list") return el("ul", { key }, ...block.items.map((item, itemIndex) =>
          el("li", { key: `${key}-${itemIndex}` }, ...renderInlineMarkdown(item, `${key}-${itemIndex}`))));
        if (block.type === "quote") return el("blockquote", { key }, ...renderInlineMarkdown(block.text, key));
        if (block.type === "code") return el("pre", { key, className: "dgt-md-code" }, el("code", null, block.text));
        return el("p", { key }, ...renderInlineMarkdown(block.text, key));
      });
      if (truncated) children.push(el("div", { key: "truncated", className: "dgt-note dgt-md-truncated" }, "…（已截断）"));
      return el("div", { className: "dgt-readme-content" }, ...children);
    }
    const LANG_COLORS = {
      Python: "#3572A5", JavaScript: "#f1e05a", TypeScript: "#3178c6", Java: "#b07219",
      C: "#555555", "C++": "#f34b7d", "C#": "#178600", Go: "#00ADD8", Rust: "#dea584",
      Ruby: "#701516", PHP: "#4F5D95", Swift: "#F05138", Kotlin: "#A97BFF", R: "#198CE7",
      Shell: "#89e051", HTML: "#e34c26", CSS: "#563d7c", Vue: "#41b883",
      "Jupyter Notebook": "#DA5B0B", Dart: "#00B4AB", Zig: "#ec915c", Lua: "#000080",
      Scala: "#c22d40", Haskell: "#5e5086", Elixir: "#6e4a7e", Clojure: "#db5855",
    };

    function langColor(language) {
      return LANG_COLORS[language] || "#8b949e";
    }

    const LS_VIEW = "dsh-github-trending:view";
    const LS_POS = "dsh-github-trending:pos";

    function loadStored(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (raw === null) return fallback;
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    }

    function storeValue(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
    }

    // ------------------------------------------------------------------- style
    const CSS = [
      ".dgt-card{position:fixed;right:24px;bottom:24px;z-index:60;width:336px;max-width:calc(100vw - 32px);",
      "border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25));",
      "background:var(--dsw-alias-bg-elevated,var(--dsw-alias-bg-base,#ffffff));",
      "box-shadow:0 14px 44px rgba(0,0,0,.18);overflow:hidden;font-size:13px;line-height:1.5;",
      "color:#1f2328;color:light-dark(#1f2328,#e7e9ea);font-family:inherit;",
      "animation:dgt-pop .16s ease;user-select:none;",
      "}.dgt-card *{box-sizing:border-box;}",
      ".dgt-card a{color:inherit;}",
      "@keyframes dgt-pop{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}",
      ".dgt-header{display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:grab;",
      "border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));}",
      ".dgt-header:active{cursor:grabbing;}",
      ".dgt-title{font-weight:700;font-size:13px;white-space:nowrap;}",
      ".dgt-chip{font-size:11px;padding:1px 8px;border-radius:10px;white-space:nowrap;",
      "border:1px solid rgba(128,128,128,.4);color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-chip-live{color:#e36209;border-color:rgba(227,98,9,.5);}",
      ".dgt-spacer{flex:1;}",
      ".dgt-ibtn{border:none;background:transparent;cursor:pointer;font-size:13px;line-height:1.2;",
      "padding:3px 7px;border-radius:6px;color:inherit;opacity:.8;}",
      ".dgt-ibtn:hover{opacity:1;background:rgba(128,128,128,.14);}",
      ".dgt-body{min-height:64px;}",
      ".dgt-loading{padding:26px 14px;text-align:center;color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-error{padding:14px;font-size:12px;color:#d1242f;}",
      ".dgt-error button{margin-top:8px;}",
      // collapsed carousel ----------------------------------------------------
      ".dgt-carousel{display:flex;gap:12px;align-items:flex-start;padding:12px 14px 8px;cursor:pointer;min-height:96px;}",
      ".dgt-carousel:hover{background:rgba(128,128,128,.05);}",
      ".dgt-rank{font-size:26px;font-weight:800;line-height:1.05;min-width:46px;text-align:center;",
      "color:#e36209;padding-top:2px;}",
      ".dgt-minfo{flex:1;min-width:0;}",
      ".dgt-mname{font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
      ".dgt-mdesc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;",
      "min-height:2.4em;margin-top:2px;font-size:12px;color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-mstats{margin-top:6px;font-size:11px;display:flex;align-items:center;gap:5px;flex-wrap:wrap;",
      "color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-langdot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none;}",
      ".dgt-dots{display:flex;gap:5px;justify-content:center;padding:4px 14px 10px;}",
      ".dgt-dot{width:6px;height:6px;padding:0;border:none;border-radius:50%;cursor:pointer;",
      "background:rgba(128,128,128,.35);transition:width .18s ease,background .18s ease;}",
      ".dgt-dot-on{width:16px;border-radius:3px;background:#e36209;}",
      // 单条轮播：外框高度与单条内容一致，无头部条/无圆点 ------------------
      ".dgt-item{padding:0;cursor:pointer;}",
      ".dgt-item:hover{background:rgba(128,128,128,.05);}",
      ".dgt-item-inner{padding:9px 10px;animation:dgt-fade .22s ease;}",
      "@keyframes dgt-fade{from{opacity:0}to{opacity:1}}",
      ".dgt-item-top{display:flex;align-items:center;gap:7px;}",
      ".dgt-item-rank{color:#e36209;font-weight:800;font-size:13.5px;white-space:nowrap;}",
      ".dgt-item-name{flex:1;min-width:0;font-weight:650;font-size:12.5px;overflow:hidden;",
      "text-overflow:ellipsis;white-space:nowrap;}",
      ".dgt-item-desc{margin-top:3px;font-size:11.5px;line-height:1.45;display:-webkit-box;",
      "-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden;",
      "color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-item-stats{margin-top:4px;line-height:1.25;display:flex;align-items:center;",
      "gap:5px;flex-wrap:wrap;font-size:11px;color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      // expanded list ----------------------------------------------------------
      ".dgt-toolbar{display:flex;align-items:center;gap:8px;padding:8px 12px 6px;}",
      ".dgt-select{flex:1;min-width:0;padding:4px 8px;border-radius:7px;font-size:12px;",
      "border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));color:inherit;",
      "background:transparent;}",
      ".dgt-select option{color:#1f2328;}",
      ".dgt-list{max-height:min(58vh,480px);overflow-y:auto;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.12));}",
      ".dgt-row{display:flex;align-items:center;gap:10px;padding:8px 12px;cursor:pointer;",
      "border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.10));}",
      ".dgt-row:hover{background:rgba(128,128,128,.07);}",
      ".dgt-row-sel{background:rgba(227,98,9,.10);}",
      ".dgt-rno{width:22px;flex:none;text-align:center;font-weight:700;color:#e36209;font-size:14px;}",
      ".dgt-rbody{flex:1;min-width:0;}",
      ".dgt-rname{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;}",
      ".dgt-rmeta{display:flex;align-items:center;gap:5px;font-size:11px;margin-top:1px;",
      "color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-rstats{flex:none;text-align:right;font-size:10px;color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-rstats b{display:block;font-size:13px;color:#e36209;font-weight:700;}",
      // detail -----------------------------------------------------------------
      ".dgt-detail{padding:12px 14px;max-height:min(64vh,520px);overflow-y:auto;}",
      ".dgt-dhead{display:flex;align-items:center;gap:8px;}",
      ".dgt-dname{flex:1;min-width:0;font-size:14px;font-weight:700;overflow-wrap:anywhere;}",
      ".dgt-ddesc{margin:8px 0 12px;font-size:12.5px;color:#3b4148;color:light-dark(#3b4148,#c8cdd2);",
      "white-space:pre-wrap;line-height:1.55;}",
      ".dgt-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;}",
      ".dgt-stat{border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));border-radius:10px;padding:8px 10px;}",
      ".dgt-stat b{display:block;font-size:15px;}",
      ".dgt-stat span{font-size:10.5px;color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      ".dgt-btn{display:block;text-align:center;text-decoration:none;border-radius:8px;padding:7px 10px;",
      "cursor:pointer;font-size:12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.35));}",
      ".dgt-btn-primary{background:#e36209;border-color:#e36209;color:#fff;font-weight:600;}",
      ".dgt-readme{margin-top:12px;border-top:1px dashed var(--dsw-alias-border-l1,rgba(128,128,128,.25));",
      "padding-top:10px;}",
      ".dgt-readme-title{font-size:11px;color:#59636e;color:light-dark(#59636e,#9aa4ad);margin-bottom:6px;}",
      ".dgt-readme-content{margin:0;padding:8px 10px;border-radius:8px;font-size:11.5px;line-height:1.55;",
      "max-height:170px;overflow:auto;background:rgba(128,128,128,.09);user-select:text;}",
      ".dgt-readme-content h1,.dgt-readme-content h2,.dgt-readme-content h3{margin:7px 0 4px;line-height:1.3;}",
      ".dgt-readme-content h1{font-size:15px}.dgt-readme-content h2{font-size:13.5px}.dgt-readme-content h3{font-size:12.5px}",
      ".dgt-readme-content p{margin:4px 0}.dgt-readme-content ul{margin:4px 0;padding-left:18px}",
      ".dgt-readme-content li{margin:2px 0}.dgt-readme-content a{color:#0969da;text-decoration:none}",
      ".dgt-readme-content a:hover{text-decoration:underline}.dgt-readme-content code{font-family:ui-monospace,Consolas,monospace;",
      "padding:1px 4px;border-radius:4px;background:rgba(128,128,128,.16)}",
      ".dgt-readme-content .dgt-md-code{margin:6px 0;padding:8px;overflow:auto;white-space:pre;",
      "border-radius:6px;background:rgba(0,0,0,.14)}.dgt-readme-content .dgt-md-code code{padding:0;background:none}",
      ".dgt-readme-content blockquote{margin:5px 0;padding:2px 8px;border-left:3px solid #e36209;",
      "color:#59636e;color:light-dark(#59636e,#aab2b9)}.dgt-md-truncated{margin-top:6px}",
      ".dgt-note{font-size:11.5px;color:#59636e;color:light-dark(#59636e,#9aa4ad);}",
      // footer & bubble ----------------------------------------------------------
      ".dgt-footer{padding:6px 12px 0;margin-bottom:-1px;line-height:1.3;font-size:10.5px;text-align:center;",
      "color:#59636e;color:light-dark(#59636e,#9aa4ad);",
      "border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.12));}",
      ".dgt-bubble{position:fixed;right:24px;bottom:24px;z-index:60;width:44px;height:44px;",
      "border-radius:50%;border:none;cursor:pointer;font-size:19px;color:#fff;background:#e36209;",
      "box-shadow:0 8px 24px rgba(227,98,9,.45);animation:dgt-pop .16s ease;}",
      ".dgt-bubble:hover{background:#f06a12;}",
    ].join("\n");

    let styleInjected = false;
    function injectStyle() {
      if (styleInjected || typeof document === "undefined") return;
      styleInjected = true;
      const node = document.createElement("style");
      node.id = "dgt-style";
      node.textContent = CSS;
      document.head.appendChild(node);
    }

    // ----------------------------------------------------------------- widget
    function TrendingWidget() {
      const [view, setView] = useState(() => {
        const saved = loadStored(LS_VIEW, null);
        return ["closed", "collapsed", "expanded", "detail"].includes(saved) ? saved : "collapsed";
      });
      const [pos, setPos] = useState(() => loadStored(LS_POS, null));
      const [meta, setMeta] = useState(null);
      const [date, setDate] = useState(null);
      const [snap, setSnap] = useState(null);
      const [items, setItems] = useState([]);
      const [loading, setLoading] = useState(false);
      const [error, setError] = useState(null);
      const [sel, setSel] = useState(0);
      const [idx, setIdx] = useState(0);
      const [paused, setPaused] = useState(false);
      const [readme, setReadme] = useState(null);
      const [readmeLoading, setReadmeLoading] = useState(false);
      const boxRef = useRef(null);
      const draggedRef = useRef(false);

      async function loadList(targetDate) {
        if (typeof targetDate !== "string" || targetDate.length === 0) return;
        setLoading(true);
        setError(null);
        try {
          const data = await api(`/github-trending/list?date=${encodeURIComponent(targetDate)}&limit=10`);
          setItems(Array.isArray(data.items) ? data.items : []);
          setSnap({ date: data.date, final: data.final === true, fetchedAt: data.fetchedAt });
          setDate(data.date);
          setSel(0);
          setIdx(0);
        } catch (err) {
          setError(errText(err));
        } finally {
          setLoading(false);
        }
      }

      async function loadMeta() {
        try {
          const data = await api("/github-trending/meta");
          setMeta(data);
          if (date === null && typeof data.defaultDate === "string") {
            setDate(data.defaultDate);
            await loadList(data.defaultDate);
          }
        } catch (err) {
          setMeta(null);
          setError(errText(err));
        }
      }

      useEffect(() => { loadMeta(); }, []);
      useEffect(() => { storeValue(LS_VIEW, view); }, [view]);
      useEffect(() => { storeValue(LS_POS, pos); }, [pos]);

      // poll while the widget is visible
      useEffect(() => {
        if (view === "closed") return undefined;
        const timer = setInterval(() => {
          loadMeta().catch(() => {});
          if (date !== null) loadList(date).catch(() => {});
        }, 10 * 60 * 1000);
        return () => clearInterval(timer);
      }, [view, date]);

      // carousel rotation in collapsed mode
      useEffect(() => {
        if (view !== "collapsed" || paused || items.length < 2) return undefined;
        const timer = setInterval(() => setIdx((i) => (i + 1) % items.length), 4000);
        return () => clearInterval(timer);
      }, [view, paused, items.length]);

      // README for the detail view
      useEffect(() => {
        if (view !== "detail") return;
        const item = items[sel];
        if (item === undefined) return;
        let active = true;
        setReadme(null);
        setReadmeLoading(true);
        api(`/github-trending/readme?full_name=${encodeURIComponent(item.full_name)}`)
          .then((data) => { if (active) setReadme(data); })
          .catch(() => { if (active) setReadme({ error: true }); })
          .finally(() => { if (active) setReadmeLoading(false); });
        return () => { active = false; };
      }, [view, sel, items]);

      function dragStart(event, allowInteractive = false) {
        if (event.button !== 0) return;
        const target = event.target;
        if (target !== null && typeof target.closest === "function"
          && !allowInteractive && target.closest("button, select, a, input")) return;
        const box = boxRef.current !== null ? boxRef.current : event.currentTarget;
        if (box === null || box === undefined) return;
        draggedRef.current = false;
        const rect = box.getBoundingClientRect();
        const base = { left: rect.left, top: rect.top };
        const startX = event.clientX;
        const startY = event.clientY;
        setPos(base);
        const onMove = (move) => {
          if (Math.abs(move.clientX - startX) > 4 || Math.abs(move.clientY - startY) > 4) draggedRef.current = true;
          const width = box.offsetWidth;
          const height = box.offsetHeight;
          setPos({
            left: clamp(base.left + move.clientX - startX, 8, Math.max(8, window.innerWidth - width - 8)),
            top: clamp(base.top + move.clientY - startY, 8, Math.max(8, window.innerHeight - height - 8)),
          });
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        event.preventDefault();
      }

      const detail = items[sel];
      const cardStyle = pos === null ? undefined : { left: pos.left, top: pos.top, right: "auto", bottom: "auto" };
      const currentIsLive = snap !== null && meta !== null && snap.date === meta.today;
      const updatedAt = snap !== null && typeof snap.fetchedAt === "string"
        ? new Date(snap.fetchedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
        : null;

      function optionLabel(entry) {
        if (meta === null) return entry.date;
        if (entry.date === meta.today) return `${entry.date} · 今日实时`;
        if (entry.date === meta.defaultDate) return `${entry.date} · 前一日`;
        return entry.date;
      }

      if (view === "closed") {
        return el("button", {
          className: "dgt-bubble",
          style: cardStyle,
          title: "打开 GitHub 热榜",
          onClick: () => {
            if (draggedRef.current) { draggedRef.current = false; return; }
            setView("collapsed");
          },
          onPointerDown: (event) => dragStart(event, true),
        }, "🔥");
      }

      // 单条轮播态：外框紧贴单条内容（高度 = 单条高度），点击展开
      if (view === "collapsed") {
        const it = items[idx];
        const statusText = loading && items.length === 0 ? "加载中…"
          : error !== null && items.length === 0 ? "加载失败，点击重试"
          : it === undefined ? "暂无数据" : null;
        return el("div", { className: "dgt-card", style: cardStyle, ref: boxRef },
          el("div", {
            className: "dgt-item",
            onPointerDown: dragStart,
            onClick: () => {
              if (draggedRef.current) { draggedRef.current = false; return; }
              setView("expanded");
            },
            onPointerEnter: () => setPaused(true),
            onPointerLeave: () => setPaused(false),
          },
            el("div", { key: idx, className: "dgt-item-inner" },
              el("div", { className: "dgt-item-top" },
                el("span", { className: "dgt-item-rank" }, `🔥 #${it === undefined ? "…" : it.rank}`),
                el("span", { className: "dgt-item-name" }, statusText !== null ? statusText : it.full_name),
                el("button", {
                  className: "dgt-ibtn",
                  title: "展开榜单",
                  onClick: (event) => { event.stopPropagation(); setView("expanded"); },
                }, "⤢"),
                el("button", {
                  className: "dgt-ibtn",
                  title: "关闭（点 🔥 重新打开）",
                  onClick: (event) => { event.stopPropagation(); setView("closed"); },
                }, "✕"),
              ),
              it === undefined ? null : el("div", { className: "dgt-item-desc" }, it.description || "（该项目没有简介）"),
              it === undefined ? null : el("div", { className: "dgt-item-stats" },
                el("span", { className: "dgt-langdot", style: { background: langColor(it.language) } }),
                it.language || "未知语言",
                el("span", null, "·"),
                `⭐ +${fmtInt(it.stars_today)} 今日`,
                el("span", null, "·"),
                `★ ${fmtK(it.stars)} 总`,
              ),
            ),
          ),
        );
      }

      return el("div", { className: "dgt-card", style: cardStyle, ref: boxRef },
        el("div", { className: "dgt-header", onPointerDown: dragStart },
          el("span", { className: "dgt-title" }, "🔥 GitHub 热榜"),
          el("span", { className: "dgt-chip" + (currentIsLive ? " dgt-chip-live" : "") },
            `${dateChip(snap === null ? date : snap.date)}${snap === null ? "" : snap.final ? " · 前一日" : " · 今日"}`
          ),
          el("span", { className: "dgt-spacer" }),
          el("button", {
            className: "dgt-ibtn",
            title: view === "expanded" || view === "detail" ? "缩小为轮播" : "展开榜单",
            onClick: () => setView(view === "expanded" || view === "detail" ? "collapsed" : "expanded"),
          }, view === "expanded" || view === "detail" ? "⤡" : "⤢"),
          el("button", { className: "dgt-ibtn", title: "关闭（点 🔥 重新打开）", onClick: () => setView("closed") }, "✕"),
        ),
        el("div", { className: "dgt-body" },
          loading && items.length === 0 ? el("div", { className: "dgt-loading" }, "加载中…")
            : error !== null && items.length === 0 ? el("div", { className: "dgt-error" },
              `加载失败：${error}`,
              el("br"),
              el("button", { className: "dgt-btn", onClick: () => { setDate(null); loadMeta(); } }, "重试"),
            )
            : view === "expanded" ? el("div", null,
              el("div", { className: "dgt-toolbar" },
                el("select", {
                  className: "dgt-select",
                  value: date ?? "",
                  onChange: (event) => { const next = event.target.value; setDate(next); loadList(next); },
                },
                  meta === null || !Array.isArray(meta.available) ? null : meta.available.map((entry) =>
                    el("option", { key: entry.date, value: entry.date }, optionLabel(entry)),
                  ),
                ),
                el("button", { className: "dgt-ibtn", title: "刷新当前日期", onClick: () => loadList(date) }, "⟳"),
              ),
              el("div", { className: "dgt-list" },
                items.length === 0 ? el("div", { className: "dgt-loading" }, "暂无数据")
                  : items.map((it, i) => el("div", {
                    key: it.full_name,
                    className: "dgt-row" + (i === sel ? " dgt-row-sel" : ""),
                    onClick: () => { setSel(i); setView("detail"); },
                  },
                    el("span", { className: "dgt-rno" }, `#${it.rank}`),
                    el("div", { className: "dgt-rbody" },
                      el("div", { className: "dgt-rname" }, it.full_name),
                      el("div", { className: "dgt-rmeta" },
                        el("span", { className: "dgt-langdot", style: { background: langColor(it.language) } }),
                        it.language || "未知语言",
                        el("span", null, "·"),
                        `★ ${fmtK(it.stars)}`,
                      ),
                    ),
                    el("div", { className: "dgt-rstats" },
                      el("b", null, `+${fmtInt(it.stars_today)}`),
                      "今日",
                    ),
                  )),
              ),
            )
            : view === "detail" && detail !== undefined ? el("div", { className: "dgt-detail" },
              el("div", { className: "dgt-dhead" },
                el("button", { className: "dgt-ibtn", title: "返回榜单", onClick: () => setView("expanded") }, "←"),
                el("div", { className: "dgt-dname" }, detail.full_name),
                el("a", { className: "dgt-ibtn", href: detail.url, target: "_blank", rel: "noreferrer", title: "在 GitHub 打开" }, "↗"),
              ),
              el("div", { className: "dgt-ddesc" }, detail.description || "（该项目没有简介）"),
              el("div", { className: "dgt-grid" },
                el("div", { className: "dgt-stat" }, el("b", null, fmtInt(detail.stars)), el("span", null, "总 Star")),
                el("div", { className: "dgt-stat" }, el("b", null, `+${fmtInt(detail.stars_today)}`), el("span", null, "今日新增")),
                el("div", { className: "dgt-stat" }, el("b", null, fmtInt(detail.forks)), el("span", null, "Forks")),
                el("div", { className: "dgt-stat" }, el("b", null, detail.language || "—"), el("span", null, "语言")),
              ),
              el("a", { className: "dgt-btn dgt-btn-primary", href: detail.url, target: "_blank", rel: "noreferrer" }, "在 GitHub 打开 ↗"),
              el("div", { className: "dgt-readme" },
                el("div", { className: "dgt-readme-title" }, "README 摘要（缓存 48 小时）"),
                readmeLoading ? el("div", { className: "dgt-note" }, "加载中…")
                  : readme === null ? null
                  : readme.error === true ? el("div", { className: "dgt-note" }, "README 加载失败（可能被限流或仓库无 README）")
                  : readme.text !== null && readme.text !== undefined && readme.text.length > 0
                    ? renderReadmeMarkdown(readme.text, readme.truncated === true)
                    : el("div", { className: "dgt-note" }, "该项目未提供 README"),
              ),
            )
            : null,
        ),
        el("div", { className: "dgt-footer" },
          `数据来源 github.com/trending · 默认展示前一日最终排名${updatedAt !== null ? ` · 更新 ${updatedAt}` : ""}`,
        ),
      );
    }

    function apply(ctx) {
      const slots = ctx.get("slots");
      if (slots === undefined) return;
      injectStyle();
      slots.inject("shell.overlay", () => slots.register(
        { name: "shell.overlay", id: "github-trending", order: 90 },
        TrendingWidget,
      ));
    }

    exports.normalizeReadmeHtml = normalizeReadmeHtml;
    exports.parseReadmeMarkdown = parseReadmeMarkdown;
    exports.apply = apply;
    return module.exports;
  },
});
