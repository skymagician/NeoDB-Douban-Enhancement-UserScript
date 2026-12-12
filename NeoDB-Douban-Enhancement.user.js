// ==UserScript==
// @name         NeoDB Douban Enhancement
// @namespace    https://github.com/skymagician/NeoDB-Douban-Enhancement-UserScript
// @version      1.2.0
// @description  豆瓣条目页显示 NeoDB 评分并一键跳转，书籍页附 Anna's / Z-Library 搜索；把豆瓣上的标记（状态/评分/短评/日期）带到 NeoDB 标记表单；NeoDB 条目页添加资源搜索链接；NeoDB 收藏单按 已标记/未标记 筛选、按 年份/评分/评分人数/标题 排序，并可一次加载全部分页。合并自「豆瓣条目跳转NeoDB条目」(#469658) 与「neodb 收藏单 筛选、排序」(#494732)。
// @author       skymagician
// @license      MIT
// @match        *://book.douban.com/subject/*
// @match        *://movie.douban.com/subject/*
// @match        *://music.douban.com/subject/*
// @match        *://www.douban.com/game/*
// @match        *://www.douban.com/location/drama/*
// @match        *://m.douban.com/book/subject/*
// @match        *://m.douban.com/movie/subject/*
// @match        *://m.douban.com/music/subject/*
// @match        https://neodb.social/*
// @match        https://eggplant.place/*
// @match        https://reviewdb.app/*
// @match        https://minreol.dk/*
// @icon         https://neodb.social/favicon.ico
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.xmlHttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      neodb.social
// @connect      eggplant.place
// @connect      reviewdb.app
// @connect      minreol.dk
// @connect      *
// @run-at       document-end
// @noframes
// @homepageURL  https://github.com/skymagician/NeoDB-Douban-Enhancement-UserScript
// @supportURL   https://github.com/skymagician/NeoDB-Douban-Enhancement-UserScript/issues
// @downloadURL  https://raw.githubusercontent.com/skymagician/NeoDB-Douban-Enhancement-UserScript/main/NeoDB-Douban-Enhancement.user.js
// @updateURL    https://raw.githubusercontent.com/skymagician/NeoDB-Douban-Enhancement-UserScript/main/NeoDB-Douban-Enhancement.user.js
// ==/UserScript==

(function () {
  'use strict';

  /* ======================== 配置 ======================== */

  const DEFAULT_INSTANCE = 'https://neodb.social';
  const NEODB_HOSTS = ['neodb.social', 'eggplant.place', 'reviewdb.app', 'minreol.dk'];
  const SYNC_KEY = 'neodb_pending_sync';
  const SYNC_TTL = 30 * 60 * 1000; // 待同步数据 30 分钟内有效

  // 影子图书馆域名经常被查封/转卖（被转卖的旧域名会跳到广告页，如 cf.tendvine.site），
  // 失效时可通过脚本菜单「设置 Anna's / Z-Library 域名」修改，无需改代码。
  // 2026-12 实测：Anna's 官方域名 annas-archive.gl / .pk / .gd（.org/.se/.li/.pm/.st 已失效或被转卖）；
  // Z-Library 可用 z-library.sk（zh. 前缀为中文界面）/ z-library.ec / z-lib.gd / 1lib.sk
  const MIRROR_DEFAULTS = { anna: 'annas-archive.gl', zlib: 'zh.z-library.sk' };

  // NeoDB 条目页附加的外部搜索链接：{q} = URL 编码后的标题，{anna}/{zlib} = 上面的域名
  const EXTRA_SEARCH = {
    book: [
      { label: "Anna's", color: '#ef6a32', url: 'https://{anna}/search?q={q}' },
      { label: 'Z-Lib', color: '#3a6ea5', url: 'https://{zlib}/s/{q}' },
    ],
    movie: [
      { label: 'CaT', color: '#061c12', url: 'https://clmclm.com/search-{q}-0-0-1.html' },
      { label: 'Ali', color: '#7f93fa', url: 'https://www.alipansou.com/search?k={q}' },
    ],
  };
  EXTRA_SEARCH.tv = EXTRA_SEARCH.movie;

  /* ======================== GM 兼容层 ======================== */
  // 同时兼容 Tampermonkey / Violentmonkey（GM_* 与 GM.*）和 Safari Userscripts（仅 GM.*）

  const hasGM4 = typeof GM !== 'undefined' && GM;
  const store = {
    async get(key, def) {
      try {
        if (hasGM4 && GM.getValue) return await GM.getValue(key, def);
        if (typeof GM_getValue === 'function') return GM_getValue(key, def);
      } catch (e) { /* ignore */ }
      return def;
    },
    async set(key, val) {
      try {
        if (hasGM4 && GM.setValue) return await GM.setValue(key, val);
        if (typeof GM_setValue === 'function') return GM_setValue(key, val);
      } catch (e) { /* ignore */ }
    },
    async del(key) {
      try {
        if (hasGM4 && GM.deleteValue) return await GM.deleteValue(key);
        if (typeof GM_deleteValue === 'function') return GM_deleteValue(key);
      } catch (e) { /* ignore */ }
    },
  };

  function gmRequest(opts) {
    const fn = (hasGM4 && GM.xmlHttpRequest) || (typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null);
    if (!fn) return Promise.reject(new Error('GM.xmlHttpRequest 不可用'));
    return new Promise((resolve, reject) => {
      fn({
        method: 'GET',
        timeout: 15000,
        ...opts,
        onload: resolve,
        onerror: reject,
        ontimeout: () => reject(new Error('timeout')),
      });
    });
  }

  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  function registerMenu(name, fn) {
    try {
      if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand(name, fn);
      else if (hasGM4 && GM.registerMenuCommand) GM.registerMenuCommand(name, fn);
    } catch (e) { /* ignore */ }
  }

  /* ======================== 通用工具 ======================== */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  function addStyle(css) {
    const s = document.createElement('style');
    s.textContent = css;
    (document.head || document.documentElement).appendChild(s);
  }

  function toast(msg, ms = 4000) {
    let box = $('#neodb-enh-toast');
    if (!box) {
      box = h('div', { id: 'neodb-enh-toast' });
      document.body.appendChild(box);
    }
    const item = h('div', { class: 'neodb-enh-toast-item' }, msg);
    box.appendChild(item);
    setTimeout(() => item.remove(), ms);
  }

  function waitFor(selector, timeout = 10000, root = document) {
    return new Promise((resolve) => {
      const found = $(selector, root);
      if (found) return resolve(found);
      const obs = new MutationObserver(() => {
        const el = $(selector, root);
        if (el) { obs.disconnect(); clearTimeout(timer); resolve(el); }
      });
      obs.observe(root === document ? document.documentElement : root, { childList: true, subtree: true });
      const timer = setTimeout(() => { obs.disconnect(); resolve(null); }, timeout);
    });
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function getInstance() {
    let inst = await store.get('neodb_instance', DEFAULT_INSTANCE);
    inst = String(inst || DEFAULT_INSTANCE).trim().replace(/\/+$/, '');
    return /^https?:\/\//.test(inst) ? inst : DEFAULT_INSTANCE;
  }

  /** 从任意豆瓣链接里提取用于比对的 key，如 subject:1293783 / game:123 / drama:456 */
  function doubanKey(url) {
    let m = /douban\.com\/(?:(?:book|movie|music)\/)?subject\/(\d+)/.exec(url);
    if (m) return 'subject:' + m[1];
    m = /douban\.com\/game\/(\d+)/.exec(url);
    if (m) return 'game:' + m[1];
    m = /douban\.com\/location\/drama\/(\d+)/.exec(url);
    if (m) return 'drama:' + m[1];
    return null;
  }

  addStyle(`
    #neodb-enh-toast{position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;flex-direction:column;gap:6px;pointer-events:none}
    .neodb-enh-toast-item{background:rgba(30,30,30,.92);color:#fff;padding:8px 12px;border-radius:6px;font-size:13px;line-height:1.5;max-width:320px;box-shadow:0 2px 8px rgba(0,0,0,.25)}
  `);

  /* ======================== 豆瓣端 ======================== */

  function canonicalDoubanUrl() {
    const { hostname, pathname } = location;
    let m;
    if (hostname === 'm.douban.com') {
      m = /^\/(book|movie|music)\/subject\/(\d+)/.exec(pathname);
      return m ? `https://${m[1]}.douban.com/subject/${m[2]}/` : null;
    }
    m = /^\/subject\/(\d+)/.exec(pathname);
    if (m && /^(book|movie|music)\.douban\.com$/.test(hostname)) return `https://${hostname}/subject/${m[1]}/`;
    m = /^\/game\/(\d+)/.exec(pathname);
    if (m) return `https://www.douban.com/game/${m[1]}/`;
    m = /^\/location\/drama\/(\d+)/.exec(pathname);
    if (m) return `https://www.douban.com/location/drama/${m[1]}/`;
    return null;
  }

  /** 读取当前用户在豆瓣上的标记（仅桌面版、已登录且已标记时有值） */
  function readDoubanMark() {
    const sect = $('#interest_sect_level');
    if (!sect) return null;
    // 未标记时这里是「想读/在读/读过」按钮
    const box = $('.a_stars', sect) || $(':scope > div', sect);
    if (!box) return null;
    const label = ($('.mr10', box) || box).textContent.replace(/\s+/g, '');
    let status = null;
    if (/我想/.test(label)) status = 'wishlist';
    else if (/我在/.test(label)) status = 'progress';
    else if (/我.{0,2}过/.test(label)) status = 'complete';
    if (!status) return null;

    const ratingInput = $('#n_rating', box) || $('input[id*="rating"]', box);
    const stars = ratingInput ? parseInt(ratingInput.value, 10) : 0;
    const rating = stars >= 1 && stars <= 5 ? stars * 2 : 0;

    const dm = /(\d{4}-\d{2}-\d{2})/.exec(box.textContent);
    const date = dm ? dm[1] : '';

    let tags = [];
    let comment = '';
    for (const span of $$(':scope > span', box)) {
      const t = span.textContent.trim();
      if (!t) continue;
      if (span.matches('.mr10') || span.id === 'rating' || span.querySelector('#rating,#n_rating,input')) continue;
      if (/^\d{4}-\d{2}-\d{2}$/.test(t)) continue;
      if (/^标签[:：]/.test(t)) { tags = t.replace(/^标签[:：]\s*/, '').split(/\s+/).filter(Boolean); continue; }
      if (span.querySelector('a') && /修改|删除/.test(t)) continue;
      comment = t; // 取最后一个符合条件的 span 作为短评
    }
    return { status, rating, date, comment, tags };
  }

  /** 豆瓣条目标题（桌面版用 v:itemreviewed，移动版回退到 og:title / 页面标题） */
  function doubanTitle() {
    const el = $('h1 span[property="v:itemreviewed"]');
    const og = $('meta[property="og:title"]');
    const t = (el && el.textContent) || (og && og.content) || document.title.replace(/\s*\(豆瓣\)\s*$/, '');
    return t.replace(/\s+/g, ' ').trim();
  }

  async function initDouban() {
    const dbUrl = canonicalDoubanUrl();
    if (!dbUrl) return;
    const instance = await getInstance();
    const searchUrl = `${instance}/search?q=${encodeURIComponent(dbUrl)}`;
    const isMobile = location.hostname === 'm.douban.com';

    addStyle(`
      .neodb-db-box{clear:both;display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:8px 0;font-size:13px}
      .neodb-db-btn{display:inline-block;padding:2px 8px;border-radius:3px;background:#d94c3a;color:#fff !important;text-decoration:none !important;line-height:20px;cursor:pointer;border:0;font-size:13px}
      .neodb-db-btn:hover{opacity:.88;background:#d94c3a !important}
      .neodb-db-btn.sync{background:#4b6ea8}
      .neodb-db-btn.sync:hover{background:#4b6ea8 !important}
      .neodb-db-btn.ext,.neodb-db-btn.ext:hover{background:var(--neodb-c) !important}
      .neodb-db-float{position:fixed;right:14px;bottom:70px;z-index:2147483646;margin:0}
    `);

    const mainBtn = h('a', { class: 'neodb-db-btn', href: searchUrl, target: '_blank', rel: 'noopener', title: '在 NeoDB 中打开（未收录时会自动导入）' }, 'NeoDB');
    const box = h('div', { class: 'neodb-db-box' }, mainBtn);

    // 放置位置：标记区下方 > 标题下方 > 右下角浮动
    const anchor = $('#interest_sect_level') || (isMobile ? $('.sub-title') || $('.title') : null) || $('h1');
    if (anchor) anchor.insertAdjacentElement('afterend', box);
    else { box.classList.add('neodb-db-float'); document.body.appendChild(box); }

    // 豆瓣上已有标记 → 提供同步按钮
    const mark = readDoubanMark();
    if (mark) {
      const statusText = { wishlist: '想看/读', progress: '在看/读', complete: '看/读过' }[mark.status];
      const tip = [`状态：${statusText}`, mark.rating ? `评分：${mark.rating / 2} 星` : '', mark.date ? `日期：${mark.date}` : '', mark.comment ? `短评：${mark.comment}` : '']
        .filter(Boolean).join('\n');
      const syncBtn = h('a', {
        class: 'neodb-db-btn sync', href: searchUrl, target: '_blank', rel: 'noopener',
        title: `把豆瓣标记填入 NeoDB 标记表单（需在 NeoDB 上确认保存）\n${tip}`,
        // 不拦截默认跳转（避免 await 后 window.open 被 Safari 等拦截弹窗），存储写入远快于新页面加载
        onclick: () => { store.set(SYNC_KEY, { key: doubanKey(dbUrl), url: dbUrl, ...mark, ts: Date.now() }); },
      }, '同步标记到 NeoDB');
      box.appendChild(syncBtn);
    }

    // 书籍页：Anna's / Z-Library 搜索链接（与 NeoDB 书籍页共用 EXTRA_SEARCH.book 和域名设置）
    if (dbUrl.startsWith('https://book.douban.com/')) {
      const title = doubanTitle();
      if (title) {
        const mirrors = await getMirrors();
        for (const s of EXTRA_SEARCH.book) {
          const a = h('a', {
            class: 'neodb-db-btn ext', href: searchSiteUrl(s, title, mirrors),
            target: '_blank', rel: 'noopener noreferrer', title: `在 ${s.label} 搜索「${title}」`,
          }, s.label);
          a.style.setProperty('--neodb-c', s.color);
          box.appendChild(a);
        }
      }
    }

    // 查询 NeoDB 是否已收录，已收录则直接链接到条目并显示评分
    try {
      const res = await gmRequest({ url: `${instance}/api/catalog/fetch?url=${encodeURIComponent(dbUrl)}`, headers: { Accept: 'application/json' } });
      let data = null;
      try { data = JSON.parse(res.responseText); } catch (e) { /* ignore */ }
      if (res.status === 202) {
        mainBtn.title = 'NeoDB 正在导入该条目，稍后刷新即可直达';
        mainBtn.textContent = 'NeoDB（导入中）';
        return;
      }
      // 某些管理器不自动跟随 302，这里手动再取一次
      if (data && !data.uuid && data.url && /^\/api\//.test(data.url)) {
        const r2 = await gmRequest({ url: instance + data.url, headers: { Accept: 'application/json' } });
        try { data = JSON.parse(r2.responseText); } catch (e) { data = null; }
      }
      if (data && data.uuid && data.url) {
        const itemUrl = instance + data.url.replace(/^\/api\//, '/');
        mainBtn.href = itemUrl;
        box.querySelectorAll('.neodb-db-btn.sync').forEach((a) => { a.href = itemUrl; });
        mainBtn.title = data.display_title || data.title || 'NeoDB';
        mainBtn.textContent = data.rating
          ? `NeoDB ★${Number(data.rating).toFixed(1)}（${data.rating_count || 0}人）`
          : 'NeoDB（暂无评分）';
      }
    } catch (e) {
      // 网络/权限问题时保留搜索链接即可
      console.debug('[NeoDB 增强] 查询失败', e);
    }
  }

  /* ======================== NeoDB：条目页 ======================== */

  function itemCategory() {
    const seg = location.pathname.split('/').filter(Boolean)[0] || '';
    return seg;
  }

  function itemTitle() {
    const h1 = $('#item-title h1');
    if (!h1) return '';
    // 只取 h1 自身的文本节点，排除 <small>(年份)</small>
    return Array.from(h1.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function searchSiteUrl(site, title, mirrors) {
    return site.url
      .replace('{anna}', mirrors.anna)
      .replace('{zlib}', mirrors.zlib)
      .replace('{q}', encodeURIComponent(title));
  }

  async function getMirrors() {
    const saved = (await store.get('neodb_mirrors', null)) || {};
    return { ...MIRROR_DEFAULTS, ...saved };
  }

  async function addExtraSearchLinks() {
    const sites = EXTRA_SEARCH[itemCategory()];
    const list = $('#item-title .site-list');
    const title = itemTitle();
    if (!sites || !list || !title || list.querySelector('.neodb-enh-ext')) return;
    const mirrors = await getMirrors();
    const more = $(':scope > a.more', list);
    for (const s of sites) {
      const href = searchSiteUrl(s, title, mirrors);
      const a = h('a', {
        class: 'neodb-enh-ext', href,
        target: '_blank', rel: 'noopener noreferrer', title: `在 ${s.label} 搜索「${title}」`,
        style: { backgroundColor: s.color, color: '#fff' },
      }, s.label);
      list.insertBefore(a, more); // more 为 null 时等同 append
    }
  }

  async function applyPendingSync() {
    const pending = await store.get(SYNC_KEY, null);
    if (!pending || !pending.key) return;
    if (Date.now() - (pending.ts || 0) > SYNC_TTL) { await store.del(SYNC_KEY); return; }

    const links = $$('#item-title .site-list a[href*="douban.com"]');
    if (!links.some((a) => doubanKey(a.href) === pending.key)) return; // 不是这个条目（可能还在搜索结果页）
    await store.del(SYNC_KEY);

    const statusBtn = $(`#item-primary-action button[data-status="${pending.status}"]`)
      || $('#item-primary-action button[data-status]');
    const editBtn = $('#item-primary-mark button.edit');
    const isNew = !!statusBtn;
    if (statusBtn) statusBtn.click();
    else if (editBtn) editBtn.click();
    else { toast('NeoDB 未登录，无法同步豆瓣标记，请登录后回到豆瓣重新点击同步。', 6000); return; }

    const form = await waitFor('dialog.mark-editor form', 10000);
    if (!form) { toast('未能打开 NeoDB 标记表单，请手动标记。'); return; }
    await sleep(150); // 等 hyperscript / 内联脚本初始化

    // 状态（编辑已有标记，或首个按钮与期望状态不同时）
    const statusInput = $('#mark-status', form);
    const sel = $(`#id_status_${pending.status}`, form);
    if (sel && statusInput && statusInput.value !== pending.status) sel.click();

    const notes = [];
    // 评分（想看/读 不评分）
    if (pending.rating && pending.status !== 'wishlist') {
      const input = $('#id_rating', form);
      const editor = $('#rating_editor', form);
      if (input) {
        input.value = String(pending.rating);
        const bar = editor && $('div', editor);
        if (bar) { bar.style.width = pending.rating * 10 + '%'; bar.classList.add('yellow'); }
        if (editor) editor.setAttribute('data-tooltip', String(pending.rating));
        notes.push(`评分 ${pending.rating}/10`);
      }
    }
    // 短评：只在为空时填写，避免覆盖 NeoDB 上已有内容
    const textarea = $('textarea[name="text"]', form);
    if (pending.comment && textarea) {
      if (!textarea.value.trim()) {
        textarea.value = pending.comment;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        notes.push('短评');
      } else if (textarea.value.trim() !== pending.comment) {
        notes.push('短评未覆盖（NeoDB 已有内容）');
      }
    }
    // 日期：仅新建标记时使用豆瓣的标记日期
    if (isNew && pending.date) {
      const earlier = $('.mark-when-earlier', form);
      const dateInput = $('input[name="mark_date"]', form);
      if (earlier && dateInput) {
        earlier.click();
        await sleep(50);
        dateInput.value = pending.date;
        dateInput.dispatchEvent(new Event('change', { bubbles: true }));
        notes.push(`日期 ${pending.date}`);
      }
    }
    toast(`已从豆瓣填入：${notes.join('、') || '状态'}。请检查后点击保存。`, 6000);
  }

  /* ======================== NeoDB：收藏单筛选/排序 ======================== */

  function initCollection() {
    if (!/^\/collection\/[^/]+\/?$/.test(location.pathname)) return;
    const first = $('article.item-card');
    if (!first) return;
    const container = first.parentElement;
    const pagination = $(':scope > nav.pagination', container) || $('nav.pagination');
    // 未登录时导航菜单里有登录链接（#logout 表单无论是否登录都存在，不能用来判断）
    const loggedIn = !$('a[href^="/account/login"]');

    addStyle(`
      .neodb-coll-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin:0 0 12px;padding:8px 10px;border:1px solid var(--pico-muted-border-color,#ddd);border-radius:6px;font-size:.85em}
      .neodb-coll-bar .grp{display:inline-flex;align-items:center;gap:4px}
      .neodb-coll-bar button,.neodb-coll-bar select{width:auto;margin:0;padding:2px 10px;font-size:1em;height:auto;line-height:1.6}
      .neodb-coll-bar select{padding-right:28px}
      .neodb-coll-bar button.on{background:var(--pico-primary-background,#1095c1);color:var(--pico-primary-inverse,#fff);border-color:transparent}
      .neodb-coll-bar .count{opacity:.75}
      .neodb-coll-hidden{display:none !important}
    `);

    const state = { filter: 'all', sortKey: 'default', dir: -1 };
    let seq = 0;
    const units = () => $$(':scope > article.item-card', container);
    const tag = (art) => { if (!art.dataset.neodbOrder) art.dataset.neodbOrder = String(seq++); };
    units().forEach(tag);

    function info(art) {
      const h5 = $('hgroup h5', art);
      const titleA = h5 && $('a', h5);
      const yearM = /(\d{4})/.exec((h5 && $('small', h5)?.textContent) || '');
      const rateM = /(\d+(?:\.\d+)?)/.exec($('.card-rating b', art)?.textContent || '');
      const voteM = /(\d[\d,]*)/.exec($('.card-rating span', art)?.textContent || '');
      return {
        title: (titleA?.textContent || '').trim(),
        year: yearM ? +yearM[1] : NaN,
        rate: rateM ? +rateM[1] : NaN,
        vote: voteM ? +voteM[1].replace(/,/g, '') : NaN,
        // 实时读取，标记后 htmx 会替换该节点
        marked: !!$('.action [data-mark-item] a.activated, .action a.activated', art) || !!$('[data-mark-detail] .mark-line', art),
        order: +art.dataset.neodbOrder,
      };
    }

    // 文章后紧跟的「同作品其他版本」<details> 与其一起移动
    function withDupes(art) {
      const nodes = [art];
      const next = art.nextElementSibling;
      if (next && next.tagName === 'DETAILS' && next.querySelector('.item-card-list')) nodes.push(next);
      return nodes;
    }

    function apply() {
      const arts = units();
      const infos = new Map(arts.map((a) => [a, info(a)]));
      // 排序
      const sorted = arts.slice().sort((a, b) => {
        const A = infos.get(a), B = infos.get(b);
        if (state.sortKey === 'default') return A.order - B.order;
        if (state.sortKey === 'title') return (A.title.localeCompare(B.title, 'zh-Hans-CN') * state.dir) || A.order - B.order;
        const x = A[state.sortKey], y = B[state.sortKey];
        const xn = Number.isNaN(x), yn = Number.isNaN(y);
        if (xn || yn) return xn === yn ? A.order - B.order : xn ? 1 : -1; // 无数据的始终排在最后
        return (x - y) * state.dir || A.order - B.order;
      });
      const anchor = pagination && pagination.parentElement === container ? pagination : null;
      const frag = document.createDocumentFragment();
      sorted.forEach((a) => withDupes(a).forEach((n) => frag.appendChild(n)));
      container.insertBefore(frag, anchor);
      // 筛选
      let shown = 0;
      for (const a of arts) {
        const m = infos.get(a).marked;
        const hide = (state.filter === 'marked' && !m) || (state.filter === 'unmarked' && m);
        withDupes(a).forEach((n) => n.classList.toggle('neodb-coll-hidden', hide));
        if (!hide) shown++;
      }
      countEl.textContent = `显示 ${shown} / ${arts.length}`;
      filterBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === state.filter));
      dirBtn.textContent = state.dir > 0 ? '↑ 升序' : '↓ 降序';
      dirBtn.disabled = state.sortKey === 'default';
    }

    const filterBtns = [['all', '全部'], ['marked', '已标记'], ['unmarked', '未标记']].map(([v, t]) =>
      h('button', { type: 'button', class: 'outline secondary', dataset: { v }, onclick: () => { state.filter = v; apply(); } }, t));
    const sortSel = h('select', { onchange: (e) => { state.sortKey = e.target.value; apply(); } },
      [['default', '默认顺序'], ['year', '年份'], ['rate', '评分'], ['vote', '评分人数'], ['title', '标题']]
        .map(([v, t]) => h('option', { value: v }, t)));
    const dirBtn = h('button', { type: 'button', class: 'outline secondary', onclick: () => { state.dir = -state.dir; apply(); } });
    const countEl = h('span', { class: 'count' });

    const bar = h('div', { class: 'neodb-coll-bar' },
      loggedIn ? h('span', { class: 'grp' }, '筛选：', filterBtns) : h('span', { class: 'count', title: '登录后可按标记状态筛选' }, '（登录后可筛选已/未标记）'),
      h('span', { class: 'grp' }, '排序：', sortSel, dirBtn),
      countEl,
    );

    // 加载全部分页，使筛选/排序覆盖整个收藏单
    const lastPage = pagination ? Math.max(1, ...$$('.num', pagination).map((n) => parseInt(n.textContent, 10)).filter((n) => n > 0)) : 1;
    if (pagination && lastPage > 1) {
      const loadBtn = h('button', { type: 'button', class: 'outline', title: '依次抓取全部分页并合并到当前页' }, `加载全部 ${lastPage} 页`);
      loadBtn.addEventListener('click', async () => {
        loadBtn.disabled = true;
        const cur = parseInt(new URLSearchParams(location.search).get('page'), 10) || 1;
        const pages = [];
        for (let p = 1; p <= lastPage; p++) if (p !== cur) pages.push(p);
        const results = new Map();
        let done = 0, failed = 0;
        const worker = async () => {
          while (pages.length) {
            const p = pages.shift();
            const u = new URL(location.href);
            u.searchParams.set('page', String(p));
            u.hash = '';
            try {
              const r = await fetch(u.href, { credentials: 'include' });
              if (!r.ok) throw new Error(r.status);
              const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
              const f = $('article.item-card', doc);
              const nodes = f ? Array.from(f.parentElement.children).filter((n) => n.matches('article.item-card') || (n.tagName === 'DETAILS' && n.querySelector('.item-card-list'))) : [];
              results.set(p, nodes);
            } catch (e) { failed++; console.warn('[NeoDB 增强] 加载第', p, '页失败', e); }
            loadBtn.textContent = `加载中 ${++done}/${lastPage - 1}…`;
          }
        };
        await Promise.all([worker(), worker(), worker()]);

        // 按页码顺序：当前页之前的插到最前，之后的接在后面
        const firstUnit = units()[0];
        const before = document.createDocumentFragment();
        const after = document.createDocumentFragment();
        // 先统一按页码重新编号，保证「默认顺序」与原收藏单一致
        seq = 0;
        const all = [];
        for (let p = 1; p <= lastPage; p++) {
          if (p === cur) { units().forEach((a) => all.push([a, null])); continue; }
          for (const n of results.get(p) || []) {
            const node = document.importNode(n, true);
            all.push([node, p < cur ? before : after]);
          }
        }
        for (const [node, frag] of all) {
          if (node.matches('article.item-card')) node.dataset.neodbOrder = String(seq++);
          if (frag) frag.appendChild(node);
        }
        const anchor = pagination.parentElement === container ? pagination : null;
        container.insertBefore(before, firstUnit);
        container.insertBefore(after, anchor);
        // 让新插入的节点上的 htmx / hyperscript（标记按钮、展开链接等）生效
        try { pageWindow.htmx && pageWindow.htmx.process(container); } catch (e) { /* ignore */ }
        try { pageWindow._hyperscript && pageWindow._hyperscript.processNode(container); } catch (e) { /* ignore */ }
        pagination.classList.add('neodb-coll-hidden');
        loadBtn.textContent = failed ? `已加载（${failed} 页失败）` : '已加载全部';
        apply();
      });
      bar.appendChild(loadBtn);
    }

    container.insertBefore(bar, first);

    // 在收藏单里标记条目后（htmx 替换节点），刷新筛选结果
    // 只关心 htmx 换入的标记节点本身；apply() 移动的是 <article>，不会触发这里，避免循环
    let pend = 0;
    new MutationObserver((muts) => {
      const hit = muts.some((m) => Array.from(m.addedNodes).some((n) => n.nodeType === 1 && n.matches('[data-mark-item],[data-mark-detail]')));
      if (!hit) return;
      clearTimeout(pend);
      pend = setTimeout(() => { units().forEach(tag); apply(); }, 200);
    }).observe(container, { childList: true, subtree: true });

    apply();
  }

  /* ======================== 入口 ======================== */

  registerMenu('设置 NeoDB 实例地址', async () => {
    const cur = await getInstance();
    const v = prompt('豆瓣页面跳转到的 NeoDB 实例（如 https://neodb.social）：', cur);
    if (v == null) return;
    const val = v.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/]+$/.test(val)) { alert('格式不正确，应形如 https://neodb.social'); return; }
    await store.set('neodb_instance', val);
    alert('已保存：' + val + '\n（非内置实例需在脚本 @match / @connect 中自行添加该域名）');
  });

  registerMenu("设置 Anna's / Z-Library 域名", async () => {
    const cur = await getMirrors();
    const ask = (label, val) => {
      const v = prompt(`${label} 域名（只填域名，如 ${val}；留空恢复默认）：`, val);
      if (v == null) return undefined;
      return v.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    };
    const anna = ask("Anna's Archive", cur.anna);
    if (anna === undefined) return;
    const zlib = ask('Z-Library', cur.zlib);
    if (zlib === undefined) return;
    const next = {};
    if (anna && anna !== MIRROR_DEFAULTS.anna) next.anna = anna;
    if (zlib && zlib !== MIRROR_DEFAULTS.zlib) next.zlib = zlib;
    await store.set('neodb_mirrors', next);
    const m = await getMirrors();
    alert(`已保存：\nAnna's → ${m.anna}\nZ-Library → ${m.zlib}\n刷新豆瓣 / NeoDB 书籍页面后生效`);
  });

  const host = location.hostname;
  if (/(^|\.)douban\.com$/.test(host)) {
    initDouban();
  } else if (NEODB_HOSTS.includes(host) || $('meta[property="og:site_name"][content*="NeoDB" i]')) {
    if ($('#item-title h1')) {
      addExtraSearchLinks();
      applyPendingSync();
    }
    initCollection();
  }
})();
