/**
 * HIPHOP 收藏柜 — 柜台模式 · 永久收藏 · 搜索添加
 */
const API_BASE = 'https://netease-cloud-music-api-xi.vercel.app';
const STORAGE_KEY = 'hiphop_collection';

// ─── 收藏管理 ───────────────────────────────────────────

function loadCollection() {
    try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
    } catch { return []; }
}

function saveCollection(list) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

// 单张专辑收藏数据
function makeAlbumData(album) {
    const ct = album.info?.commentThread;
    return {
        id: album.id,
        name: album.name,
        picUrl: (album.picUrl || '').replace(/^http:/, 'https:'),
        blurPicUrl: (album.blurPicUrl || album.picUrl || '').replace(/^http:/, 'https:'),
        artist: album.artist?.name || (album.artists?.[0]?.name) || '未知歌手',
        type: album.type || '专辑',
        publishTime: album.publishTime || 0,
        company: album.company || '',
        description: album.description || album.briefDesc || '',
        // detail 字段在查看详情时补充
        songs: album.songs || [],
        subType: album.subType || '',
        collectedAt: Date.now(),
        _stats: {
            commentCount: ct?.commentCount ?? 0,
            shareCount:   ct?.shareCount ?? 0,
            subCount:     0   // 由 loadSongsIfNeeded 补全
        }
    };
}

// ─── DOM ─────────────────────────────────────────────────

const $ = id => document.getElementById(id);
const emptyState   = $('emptyState');
const displayArea  = $('displayArea');
const albumCover   = $('albumCover');
const albumFrame   = $('albumFrame');
const albumName    = $('albumName');
const albumArtist  = $('albumArtist');
const albumType    = $('albumType');
const albumYear    = $('albumYear');
const albumCompany = $('albumCompany');
const albumDesc    = $('albumDesc');
const albumTrack   = $('albumTracklist');
const statComments = $('statComments');
const statSubs     = $('statSubs');
const statShares   = $('statShares');
const dotBar       = $('dotBar');
const countEl      = $('collectionCount');
const badgeEl      = $('collectionBadge');
const navPrev      = $('navPrev');
const navNext      = $('navNext');
const btnAddEmpty  = $('btnAddEmpty');
const btnAddSmall  = $('btnAddSmall');
const btnDelete    = $('btnDelete');
const btnMode      = $('btnMode');
const albumStage   = $('albumStage');
const displayBody  = document.querySelector('.display-area');

// Search
const searchOverlay = $('searchOverlay');
const searchClose   = $('searchClose');
const searchInput   = $('searchInput');
const searchBtn     = $('searchBtn');
const searchResults = $('searchResults');
const searchLoading = $('searchLoading');

// ─── 状态 ─────────────────────────────────────────────────

let collection = [];        // 完整收藏数据（含 songs）
let currentIndex = 0;

// ─── 渲染主界面 ─────────────────────────────────────────

function render() {
    collection = loadCollection();
    const count = collection.length;

    countEl.textContent = `共 ${count} 张专辑`;
    badgeEl.textContent = count;

    if (count === 0) {
        emptyState.style.display = 'flex';
        displayArea.style.display = 'none';
        return;
    }

    emptyState.style.display = 'none';
    displayArea.style.display = 'flex';

    // 修正索引
    if (currentIndex >= count) currentIndex = count - 1;
    if (currentIndex < 0) currentIndex = 0;

    renderAlbum(currentIndex);
    renderDots();
}

function renderAlbum(index) {
    clearDeleteConfirm();
    const data = collection[index];
    if (!data) return;

    albumCover.src = data.picUrl;
    albumCover.alt = data.name;
    albumFrame.style.display = 'block';

    albumName.textContent = data.name;
    albumArtist.textContent = data.artist;
    albumType.textContent = data.type + (data.subType ? ` · ${data.subType}` : '');
    albumYear.textContent = data.publishTime ? formatDate(data.publishTime) : '';
    albumCompany.textContent = data.company || '未知厂牌';
    albumDesc.textContent = data.description || '暂无专辑介绍';

    // 网易云互动数据
    if (data._stats) {
        statComments.textContent = formatNum(data._stats.commentCount);
        statSubs.textContent     = formatNum(data._stats.subCount);
        statShares.textContent   = formatNum(data._stats.shareCount);
    } else {
        statComments.textContent = '--';
        statSubs.textContent     = '--';
        statShares.textContent   = '--';
    }

    // 歌曲目录
    if (data.songs && data.songs.length > 0) {
        albumTrack.innerHTML = data.songs.map((song, i) => {
            const artists = song.ar ? song.ar.map(a => a.name).join(' / ') : data.artist;
            const dur = formatTime(song.dt);
            const link = `https://music.163.com/#/song?id=${song.id}`;
            return `
                <div class="track-row">
                    <span class="track-num">${i+1}</span>
                    <span class="track-name">${esc(song.name)}</span>
                    <span class="track-dur">${dur}</span>
                    <span class="track-link"><a href="${link}" target="_blank" rel="noopener">点击收听</a></span>
                </div>`;
        }).join('');
    } else {
        albumTrack.innerHTML = '<div style="color:var(--text-muted);font-size:12px;padding:8px 0;">加载歌曲中…</div>';
    }

    // 异步补全缺失数据（旧数据可能没有 _stats 或 subCount）
    const needsStats = !data._stats || !data._stats.subCount;
    const needsSongs = !data.songs || data.songs.length === 0;
    if (needsStats || needsSongs) {
        loadSongsIfNeeded(data, index);
    }
}

async function loadSongsIfNeeded(data, index) {
    // 已有完整数据（songs + stats 含 subCount）则跳过
    if (data.songs?.length && data._stats?.subCount) return;
    if (data._loading) return;
    data._loading = true;

    try {
        const [albumRes, dynamicRes] = await Promise.all([
            fetch(`${API_BASE}/album?id=${data.id}`),
            fetch(`${API_BASE}/album/detail/dynamic?id=${data.id}`)
        ]);

        const json = await albumRes.json();
        if (json.code !== 200) throw new Error('API error');

        const songs = json.songs || [];
        const album = json.album || {};

        // 补全数据
        data.songs = songs;
        if (album.company) data.company = album.company;
        if (album.description) data.description = album.description;
        data.subType = album.subType || data.subType;

        // 网易云互动数据（含专辑收藏数）
        const ct = album.info?.commentThread;
        let subCount = 0;
        try {
            const dyn = await dynamicRes.json();
            if (dyn.code === 200 && dyn.subCount != null) subCount = dyn.subCount;
        } catch {}

        data._stats = {
            commentCount: ct?.commentCount ?? 0,
            shareCount:   ct?.shareCount ?? 0,
            subCount:     subCount
        };

        // 写回 localStorage
        collection[index] = data;
        saveCollection(collection);

        // 如果当前展示的就是这一张，刷新歌曲列表
        if (index === currentIndex) {
            renderAlbum(currentIndex);
        }
    } catch (e) {
        console.error('加载歌曲失败', e);
        if (index === currentIndex) {
            albumTrack.innerHTML = '<div style="color:var(--text-muted);font-size:12px;padding:8px 0;">加载失败</div>';
        }
    } finally {
        data._loading = false;
    }
}

function renderDots() {
    dotBar.innerHTML = collection.map((_, i) =>
        `<span class="dot${i === currentIndex ? ' active' : ''}" data-i="${i}"></span>`
    ).join('');

    dotBar.querySelectorAll('.dot').forEach(el => {
        el.addEventListener('click', () => {
            currentIndex = parseInt(el.dataset.i);
            renderAlbum(currentIndex);
            renderDots();
            triggerSlide();
        });
    });
}


function openSearch() {
    searchOverlay.classList.add('active');
    searchInput.value = '';
    searchResults.innerHTML = '<div class="search-hint">输入关键词开始搜索</div>';
    searchLoading.classList.remove('active');
    setTimeout(() => searchInput.focus(), 100);
}

btnAddEmpty.addEventListener('click', openSearch);
btnAddSmall.addEventListener('click', openSearch);
searchClose.addEventListener('click', () => searchOverlay.classList.remove('active'));
searchOverlay.addEventListener('click', e => { if (e.target === searchOverlay) searchOverlay.classList.remove('active'); });

// ─── 搜索 ─────────────────────────────────────────────────

let searchTimer = null;

async function doSearch(keyword) {
    const q = keyword.trim();
    if (!q) return;

    searchLoading.classList.add('active');
    searchResults.innerHTML = '';

    try {
        const res = await fetch(`${API_BASE}/search?keywords=${encodeURIComponent(q)}&type=10&limit=40`);
        const data = await res.json();
        searchLoading.classList.remove('active');

        if (data.code !== 200 || !data.result?.albums) {
            searchResults.innerHTML = '<div class="search-hint">搜索失败，请重试</div>';
            return;
        }

        const albums = data.result.albums;
        if (albums.length === 0) {
            searchResults.innerHTML = '<div class="search-hint">未找到相关专辑</div>';
            return;
        }

        renderSearchResults(albums);
    } catch (e) {
        searchLoading.classList.remove('active');
        searchResults.innerHTML = '<div class="search-hint">网络错误，请检查连接</div>';
    }
}

function renderSearchResults(albums) {
    const existingIds = new Set(collection.map(a => a.id));

    searchResults.innerHTML = `<div class="search-results-grid">
        ${albums.map(album => {
            const picUrl = (album.picUrl || '').replace(/^http:/, 'https:');
            const artist = album.artist?.name || (album.artists?.[0]?.name) || '未知';
            const has = existingIds.has(album.id);
            return `
                <div class="search-result-card" data-id="${album.id}" data-has="${has}">
                    <img src="${picUrl}" alt="${esc(album.name)}" loading="lazy">
                    <span class="sr-badge">${esc(album.type || '专辑')}</span>
                    ${has ? '<span class="sr-check">✓</span>' : ''}
                    <div class="sr-info">
                        <div class="sr-name">${esc(album.name)}</div>
                        <div class="sr-artist">${esc(artist)}</div>
                    </div>
                </div>`;
        }).join('')}
    </div>`;

    // 点击添加
    searchResults.querySelectorAll('.search-result-card').forEach(el => {
        el.addEventListener('click', async () => {
            const id = parseInt(el.dataset.id);
            if (el.dataset.has === 'true') return; // 已收藏
            try {
                const res = await fetch(`${API_BASE}/album?id=${id}`);
                const json = await res.json();
                if (json.code !== 200) return;

                const albumData = makeAlbumData(json.album);
                albumData.songs = json.songs || [];

                // 合并到收藏
                collection = loadCollection();
                // 防止重复添加（并发安全）
                if (collection.some(a => a.id === id)) return;

                collection.push(albumData);
                saveCollection(collection);

                // 跳转到新专辑
                currentIndex = collection.length - 1;
                render();

                // 关闭搜索
                searchOverlay.classList.remove('active');
            } catch (e) {
                console.error('添加失败', e);
            }
        });
    });
}

// 输入框事件
searchBtn.addEventListener('click', () => {
    doSearch(searchInput.value);
    // 保存搜索结果供后续使用
    // 这里不保存，直接通过 API 获取
});

searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
        doSearch(searchInput.value);
    }
});

// 标签
document.querySelectorAll('.tag').forEach(tag => {
    tag.addEventListener('click', () => {
        searchInput.value = tag.dataset.k;
        doSearch(tag.dataset.k);
    });
});

// ─── 工具函数 ───────────────────────────────────────────

function formatDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return `${d.getFullYear()}.${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`;
}

function formatTime(ms) {
    if (!ms) return '--:--';
    const t = Math.floor(ms / 1000);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function esc(s) {
    if (!s) return '';
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
}

function formatNum(n) {
    if (n == null || isNaN(n)) return '--';
    if (n >= 10000) return (n / 10000).toFixed(1) + '万';
    return String(n);
}

// ─── 键盘快捷键（搜索内支持 Esc 关闭） ─────────────────

document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && searchOverlay.classList.contains('active')) {
        searchOverlay.classList.remove('active');
    }
});

// ─── 删除专辑 ─────────────────────────────────────────────

let deleteConfirmTimer = null;

function clearDeleteConfirm() {
    if (deleteConfirmTimer) {
        clearTimeout(deleteConfirmTimer);
        deleteConfirmTimer = null;
    }
    btnDelete.classList.remove('confirm');
    btnDelete.textContent = '🗑️';
}

btnDelete.addEventListener('click', () => {
    if (collection.length === 0) return;

    if (btnDelete.classList.contains('confirm')) {
        // 二次点击 → 执行删除
        clearDeleteConfirm();
        collection.splice(currentIndex, 1);
        saveCollection(collection);
        if (currentIndex >= collection.length && currentIndex > 0) {
            currentIndex = collection.length - 1;
        }
        render();
        return;
    }

    // 首次点击 → 确认态（3 秒自动恢复）
    btnDelete.classList.add('confirm');
    btnDelete.textContent = '确认删除?';
    deleteConfirmTimer = setTimeout(clearDeleteConfirm, 3000);
});

// 点击其他地方或切换专辑时取消确认态
document.addEventListener('click', (e) => {
    if (deleteConfirmTimer && !e.target.closest('#btnDelete')) {
        clearDeleteConfirm();
    }
});

// ─── 切换展示模式 ─────────────────────────────────────────

let isGalleryMode = false;

btnMode.addEventListener('click', () => {
    isGalleryMode = !isGalleryMode;
    btnMode.textContent = isGalleryMode ? '⊟' : '⊞';
    btnMode.classList.toggle('active', isGalleryMode);
    displayBody.classList.toggle('gallery-mode', isGalleryMode);
    // gallery 下隐藏删除按钮（防止误操作）
    btnDelete.style.display = isGalleryMode ? 'none' : '';
});

// ─── 导航动效 ─────────────────────────────────────────────

function triggerSlide() {
    albumStage.classList.remove('slide-in');
    // 强制 reflow 让动画重新触发
    void albumStage.offsetWidth;
    albumStage.classList.add('slide-in');
}

// ─── 导航（带动效） ───────────────────────────────────────

navPrev.addEventListener('click', () => {
    if (collection.length === 0) return;
    currentIndex = (currentIndex - 1 + collection.length) % collection.length;
    renderAlbum(currentIndex);
    renderDots();
    triggerSlide();
});

navNext.addEventListener('click', () => {
    if (collection.length === 0) return;
    currentIndex = (currentIndex + 1) % collection.length;
    renderAlbum(currentIndex);
    renderDots();
    triggerSlide();
});

// ─── 键盘左右键（带动效） ─────────────────────────────────

document.addEventListener('keydown', e => {
    if (searchOverlay.classList.contains('active')) return;
    if (e.key === 'ArrowLeft')  { navPrev.click(); e.preventDefault(); }
    if (e.key === 'ArrowRight') { navNext.click(); e.preventDefault(); }
});

// ─── 启动 ─────────────────────────────────────────────────

render();
