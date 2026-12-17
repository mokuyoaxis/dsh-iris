const $ = selector => document.querySelector(selector);
const element = (tag, text, className) => { const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node; };

const VIDEO_RECIPES = ['video-generate/v0', 'video-i2v/v0', 'video-s2v/v0'];
const MATCH_LABELS = {
  source: '用作来源', output: '本流程产出', comparison: '对比图',
  selection: '已选用', report: '报告', 'retried-from': '重试来源'
};

function cardInfo(title, run) {
  const info = element('div', '', 'gallery-info');
  const meta = element('p', '', 'gallery-meta');
  const date = new Date(run.updatedAt).toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const [provider, model] = run.modelRef.split('::');
  meta.title = run.modelRef;
  meta.append(element('span', model ?? provider, 'gallery-model'),
    element('span', model ? date + ' · ' + provider : date, 'gallery-date'));
  info.append(element('strong', title), meta);
  return info;
}

function showMatch(info, button, run) {
  if (!run.matchRoles) return;
  const text = '匹配作品 · ' + run.matchRoles.map(role => MATCH_LABELS[role]).join('、');
  info.append(element('span', text, 'gallery-match'));
  button.setAttribute('aria-description', text);
}

/** Read-only gallery. Preview bytes are fetched only while a card is visible. */
export function createGallery({ openRun, describe }) {
  let client, visible = false, filter = 'all', kind = 'image', query = '', audioEnabled = false, musicEnabled = false, videoEnabled = false, visionEnabled = false, busy = false, ticket = 0, controller, observer, activeAudio;
  let searchTimer, snapshot, returnId;
  const searchInput = $('#gallery-search');
  const previews = new Map();
  const multiKind = () => audioEnabled || musicEnabled || videoEnabled || visionEnabled;
  function openRunFromCard(id) {
    returnId = id;
    $('#gallery-return').hidden = false;
    openRun(id);
  }
  function forgetOrigin() {
    returnId = null;
    $('#gallery-return').hidden = true;
    if (!visible) snapshot = null;
  }
  function invalidate() {
    snapshot = null;
    if (visible) void load();
  }
  function syncRun(view) {
    if (!snapshot || returnId !== view.id) return;
    const index = snapshot.runs.findIndex(item => item.id === view.id);
    const run = snapshot.runs[index];
    if (!run || run.revision >= view.revision) return;
    // Selection only references an existing source/output. Other changes can
    // introduce new search matches, so they require a fresh list.
    if (!view.selection || view.output?.artifactId !== run.output?.artifactId) {
      snapshot = null;
      return;
    }
    if (!run.selection) {
      snapshot.counts.selected++;
      snapshot.counts.unselected--;
    }
    run.selection = { artifactId: view.selection.artifactId };
    run.revision = view.revision;
    run.updatedAt = view.updatedAt;
    if (run.matchRoles) {
      run.matchRoles = run.matchRoles.filter(role => role !== 'selection');
      if (query.toLowerCase() === run.selection.artifactId) run.matchRoles.push('selection');
    }
    if (filter === 'unselected') {
      snapshot.runs.splice(index, 1);
      snapshot.total--;
      if (snapshot.nextCursor === run.id) snapshot.nextCursor = snapshot.runs.at(-1)?.id ?? null;
    }
  }
  function clearAudio() {
    if (!activeAudio) return;
    activeAudio.controller.abort(); activeAudio.player.pause(); activeAudio.player.removeAttribute('src'); activeAudio.player.load(); activeAudio.player.hidden = true;
    if (activeAudio.url) URL.revokeObjectURL(activeAudio.url);
    activeAudio.button.disabled = false; activeAudio.button.hidden = false; activeAudio = null;
  }
  function clear() {
    clearTimeout(searchTimer);
    controller?.abort(); observer?.disconnect(); observer = null;
    clearAudio();
    for (const item of previews.values()) { item.controller.abort(); if (item.url) URL.revokeObjectURL(item.url); }
    previews.clear();
  }
  function observe() {
    observer?.disconnect();
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const item = previews.get(entry.target); if (!item) continue;
        if (!entry.isIntersecting) continue;
        if (item.url || item.loading) continue;
        const at = ticket, http = client, job = item.controller = new AbortController(); item.loading = true;
        void http.get('/api/v0/artifacts/' + item.artifactId + '/content', { binary: true, signal: job.signal }).then(async blob => {
          if (!visible || at !== ticket || job.signal.aborted) return;
          item.url = URL.createObjectURL(blob); item.image.src = item.url; await item.image.decode();
          if (!visible || at !== ticket || job.signal.aborted) return;
          item.image.hidden = false; item.marker.hidden = true;
        }).catch(error => {
          if (!job.signal.aborted && at === ticket) item.marker.textContent = '预览暂不可用';
        }).finally(() => { if (item.controller === job) item.loading = false; });
      }
    });
    for (const card of previews.keys()) observer.observe(card);
  }
  function card(run) {
    if (['speech/v0', 'transcribe/v0', 'music/v0', ...VIDEO_RECIPES].includes(run.recipe)) return audioCard(run);
    const vision = ['vision/v0', 'ocr/v0', 'locate/v0', 'summarize/v0'].includes(run.recipe), ocr = run.recipe === 'ocr/v0';
    const visionName = ocr ? '图片文字识别' : run.recipe === 'locate/v0' ? '视觉定位' : run.recipe === 'summarize/v0' ? '多模态摘要' : '看图问答';
    const button = element('button', '', 'gallery-card'); button.type = 'button'; button.dataset.galleryRun = run.id;
    button.setAttribute('aria-label', vision
      ? `打开${visionName}流程 · ` + (run.output ? (run.recipe === 'locate/v0' ? '已保存结果' : '已保存文字') : '待完成')
      : '打开图片流程 · ' + (run.selection ? '已选择' : '未选择'));
    const cover = element('div', '', 'gallery-cover'), image = document.createElement('img'), marker = element('span', '读取预览…');
    const preview = vision ? run.source || run.sources?.[0] : run.selection || run.output || run.source;
    image.alt = vision ? '此流程原图' : run.selection ? '此流程已选作品' : run.source ? '此流程原图或结果' : '此流程生成结果'; image.hidden = true; cover.append(image, marker);
    const info = cardInfo(vision
      ? (run.output ? '已保存 · ' : '待完成 · ') + visionName
      : run.selection ? '已选择 · 图片流程' : '未选择 · 图片流程', run);
    showMatch(info, button, run);
    button.append(cover, info); button.addEventListener('click', () => openRunFromCard(run.id));
    if (preview) previews.set(button, { artifactId: preview.artifactId, image, marker, controller: new AbortController(), url: null, loading: false });
    else marker.textContent = '尚未生成';
    return button;
  }
  function audioCard(run) {
    const speech = run.recipe === 'speech/v0', music = run.recipe === 'music/v0', video = VIDEO_RECIPES.includes(run.recipe), article = element('article', '', 'gallery-card gallery-audio'); article.dataset.galleryRun = run.id;
    const cover = element('div', '', 'gallery-audio-cover');
    const videoTag = run.recipe === 'video-i2v/v0' ? 'I2V' : run.recipe === 'video-s2v/v0' ? 'S2V' : 'T2V';
    const firstFrame = run.recipe === 'video-i2v/v0' ? run.source : run.recipe === 'video-s2v/v0' ? run.sources?.[0] : null;
    const icon = element('span', video ? '▷' : speech || music ? '♪' : '≋', 'gallery-audio-icon');
    const badge = element('span', video ? videoTag : music ? 'MUSIC' : speech ? 'VOICE' : 'TRANSCRIPT', 'eyebrow');
    if (firstFrame) {
      cover.classList.add('has-thumb');
      const thumb = document.createElement('img');
      thumb.alt = '视频首帧封面';
      thumb.hidden = true;
      cover.append(thumb, icon, badge);
      previews.set(article, { artifactId: firstFrame.artifactId, image: thumb, marker: icon, controller: new AbortController(), url: null, loading: false });
    } else {
      cover.append(icon, badge);
    }
    const title = run.recipe === 'video-i2v/v0' ? '图生视频' : run.recipe === 'video-s2v/v0' ? '数字人视频' : video ? '视频生成' : music ? '音乐生成' : speech ? '语音合成' : '音频转写';
    const info = cardInfo((run.output ? '已保存 · ' : '待完成 · ') + title, run);
    const actions = element('div', '', 'export-actions'), open = element('button', video || speech || music ? '查看作品' : '查看文字', 'quiet'); open.type = 'button';
    showMatch(info, open, run);
    open.addEventListener('click', () => openRunFromCard(run.id)); actions.append(open);
    const artifact = speech || music || video ? run.output : run.source;
    if (artifact) {
      const play = element('button', video ? '载入视频' : speech || music ? '载入试听' : '载入原音频', 'quiet'); play.type = 'button'; play.dataset.galleryPlay = run.id; actions.append(play);
      const player = document.createElement(video ? 'video' : 'audio'); player.playsInline = true; player.controls = true; player.preload = 'metadata'; player.hidden = true;
      const note = element('p', '', 'field-note');
      play.addEventListener('click', async () => {
        clearAudio();
        const at = ticket, http = client, job = { controller: new AbortController(), player, button: play, url: null };
        activeAudio = job; play.disabled = true; note.textContent = video ? '读取原视频…' : '读取音频…';
        try {
          const blob = await http.get('/api/v0/artifacts/' + artifact.artifactId + (video ? '/video' : '/audio'), { binary: true, signal: job.controller.signal });
          if (!visible || at !== ticket || job !== activeAudio) return;
          job.url = URL.createObjectURL(blob); player.src = job.url; player.hidden = false; play.hidden = true; note.textContent = video ? '点击播放；仅载入原视频，不调用模型。' : '点击播放器试听。';
        } catch (error) { if (job === activeAudio && !job.controller.signal.aborted) note.textContent = describe(error); }
        finally { if (job === activeAudio) play.disabled = false; }
      });
      info.append(actions, player, note);
    } else info.append(actions);
    article.append(cover, info); return article;
  }
  function counts(value) {
    for (const button of document.querySelectorAll('#gallery-filters button')) {
      button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
      button.querySelector('span').textContent = String(value[button.dataset.filter]);
    }
  }
  function renderPage(runs, targetId, notice = '') {
    const grid = $('#gallery-grid');
    const { total } = snapshot;
    counts(snapshot.counts);
    grid.append(...runs.map(card));
    $('#gallery-more').hidden = !snapshot.nextCursor;
    $('#gallery-empty').hidden = total !== 0;
    $('#gallery-search-all').hidden = !(total === 0 && query && multiKind() && kind !== 'all');
    if (targetId) {
      const target = grid.querySelector('[data-gallery-run="' + targetId + '"]');
      if (target) {
        const button = target.matches('button') ? target : target.querySelector('button');
        button.scrollIntoView({ block: 'nearest' });
        button.focus({ preventScroll: true });
      } else {
        notice = '已选用该作品，已从未选择列表移除。';
        $('#gallery-filters [aria-pressed="true"]').focus();
      }
    }
    $('#gallery-feedback').textContent = notice + (query ? '找到 ' + total + ' 个流程'
      : total ? '共 ' + total + ' 个流程 · 点击作品接回创作' : '');
    observe();
  }
  function load(more = false, waitMs = 0, notice = '') {
    const cursor = snapshot?.nextCursor;
    if (!client || !visible || more && (busy || !cursor)) return;
    const at = ++ticket, http = client; busy = true;
    if (!more) {
      clear(); snapshot = null;
      $('#gallery-grid').replaceChildren(); $('#gallery-more').hidden = true;
    } else for (const item of previews.values()) { if (item.loading) { item.controller.abort(); item.loading = false; } }
    controller = new AbortController(); const signal = controller.signal;
    $('#gallery-grid').setAttribute('aria-busy', 'true'); $('#gallery-more').disabled = true;
    const search = query;
    $('#gallery-feedback').textContent = search ? '正在搜索流程…' : '正在读取作品…';
    $('#gallery-empty').hidden = true;
    $('#gallery-search-all').hidden = true;
    const params = new URLSearchParams({ limit: '20', selection: filter,
      ...(multiKind() ? { kind } : {}), ...(more ? { cursor } : {}), ...(search ? { q: search } : {}) });
    async function fetchPage() {
      try {
        const value = await http.get('/api/v0/runs?' + params, { signal });
        if (at !== ticket || client !== http || !visible) return;
        if (value.contractVersion !== 0 || !value.counts || !Array.isArray(value.runs)) throw new TypeError('不支持的作品列表');
        if (more && (value.counts.all !== snapshot.counts.all || value.counts.selected !== snapshot.counts.selected)) {
          return load(false, 0, '作品列表已变化，已从第一页重新读取。');
        }
        if (more) {
          snapshot.runs.push(...value.runs);
          snapshot.nextCursor = value.nextCursor;
        } else snapshot = value;
        renderPage(value.runs, null, notice);
      } catch (error) {
        if (at !== ticket || signal.aborted) return;
        if (more && error.code === 'IRIS_API_INPUT_INVALID') {
          return load(false, 0, '分页位置已失效，已从第一页重新读取。');
        }
        $('#gallery-feedback').textContent = describe(error);
      } finally { if (at === ticket) { busy = false; $('#gallery-grid').setAttribute('aria-busy', 'false'); $('#gallery-more').disabled = false; } }
    }
    if (waitMs) searchTimer = setTimeout(fetchPage, waitMs);
    else return fetchPage();
  }
  function selectKind(nextKind) {
    kind = nextKind; filter = 'all';
    for (const item of document.querySelectorAll('[data-gallery-kind]')) item.setAttribute('aria-pressed', String(item.dataset.galleryKind === kind));
    $('#gallery-filters').hidden = kind !== 'image'; void load();
  }
  for (const button of document.querySelectorAll('#gallery-filters button')) button.addEventListener('click', () => {
    if (button.dataset.filter === filter) return;
    filter = button.dataset.filter;
    for (const item of document.querySelectorAll('#gallery-filters button')) item.setAttribute('aria-pressed', String(item === button));
    void load();
  });
  for (const button of document.querySelectorAll('[data-gallery-kind]')) button.addEventListener('click', () => {
    if (!multiKind() || button.hidden || button.dataset.galleryKind === kind) return;
    selectKind(button.dataset.galleryKind);
  });
  $('#gallery-search-all').addEventListener('click', () => {
    if (!multiKind() || kind === 'all') return;
    selectKind('all');
  });
  function searchChanged(event) {
    if (event.isComposing) return;
    const next = searchInput.value.trim();
    if (query === next) return;
    query = next;
    void load(false, query ? 200 : 0);
  }
  searchInput.addEventListener('input', searchChanged);
  searchInput.addEventListener('compositionend', searchChanged);
  $('#gallery-refresh').addEventListener('click', () => { void load(); });
  $('#gallery-more').addEventListener('click', () => { void load(true); });
  return Object.freeze({
    connect(http, session) { client = http; audioEnabled = session?.audio === true; musicEnabled = session?.music === true; videoEnabled = session?.video === true; visionEnabled = session?.vision === true; $('#gallery-types').hidden = !multiKind();
      for (const item of document.querySelectorAll('[data-gallery-kind]')) {
        const type = item.dataset.galleryKind;
        item.hidden = type === 'all' || type === 'image' ? false : type === 'video' ? !videoEnabled : type === 'music' ? !musicEnabled : ['vision', 'ocr', 'locate', 'summarize'].includes(type) ? !visionEnabled : !audioEnabled;
      } },
    forgetOrigin, invalidate, syncRun,
    show(value) {
      if (visible === value) return;
      visible = value;
      if (!visible) {
        ticket++; busy = false; clear(); $('#gallery-grid').replaceChildren();
        if (!returnId) snapshot = null;
        return;
      }
      const targetId = returnId;
      forgetOrigin();
      if (!snapshot || !snapshot.runs.length && snapshot.total) {
        void load(false, 0, targetId ? '作品列表已变化，已重新读取。' : '');
        return;
      }
      $('#gallery-grid').setAttribute('aria-busy', 'false');
      $('#gallery-more').disabled = false;
      renderPage(snapshot.runs, targetId);
    },
    disconnect() { visible = false; client = null; ticket++; busy = false; filter = 'all'; kind = 'image'; query = ''; searchInput.value = ''; audioEnabled = musicEnabled = videoEnabled = visionEnabled = false; clear();
      forgetOrigin();
      for (const item of document.querySelectorAll('[data-gallery-kind]')) {
        item.setAttribute('aria-pressed', String(item.dataset.galleryKind === kind));
        item.hidden = item.dataset.galleryKind !== 'image';
      }
      $('#gallery-types').hidden = true; $('#gallery-filters').hidden = false; $('#gallery-search-all').hidden = true; $('#gallery-grid').replaceChildren(); counts({ all: 0, selected: 0, unselected: 0 }); $('#gallery-feedback').textContent = ''; },
    refresh() { return load(); }
  });
}
