/** Main SPA Dashboard controller: YouTube-style library, downloads, chat merge, settings. */

import { formatTime } from '/chat.js';
import { WatchController } from '/watch.js';

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function parseOffsetSeconds(raw) {
  const str = String(raw || '').trim();
  if (!str) return 0;
  if (str.includes(':')) {
    const parts = str.split(':').map((p) => Number(p));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return NaN;
  }
  const num = parseFloat(str);
  return Number.isFinite(num) ? num : NaN;
}

const FILTER_TITLES = {
  all: 'All Streams',
  with_chat: 'Streams With Chat',
  no_chat: 'Streams Missing Chat',
  in_progress: 'In Progress',
};

class StreamVaultApp {
  constructor() {
    this.videos = [];
    this.chats = [];
    this.settings = null;
    this.jobs = [];
    this.activeFilter = 'all';
    this.sortBy = 'newest';
    this.searchQuery = '';
    this.openDropdownId = null;
    this.pairingVideo = null;
    this.thumbPollTimer = null;
    this.queuePollTimer = null;
    this.lastJobStates = new Map();
    this.expandedLogJobIds = new Set();
    this.dismissedJobIds = new Set();
    this.confirmCancelJobId = null;
    this.pendingDeleteVideo = null;
    this.lastFocusedEl = null;

    this.libraryView = document.getElementById('library-view');
    this.videoGrid = document.getElementById('video-grid');
    this.continueShelf = document.getElementById('continue-shelf');
    this.continueGrid = document.getElementById('continue-grid');
    this.emptyState = document.getElementById('empty-library');
    this.searchInput = document.getElementById('search-input');
    this.sortSelect = document.getElementById('sort-select');
    this.queueBadge = document.getElementById('queue-badge');
    this.mobileQueueBadge = document.getElementById('mobile-queue-badge');
    this.toastEl = document.getElementById('toast');

    this.watch = new WatchController({
      onExit: () => {
        this.libraryView.classList.add('active');
        window.history.replaceState(null, '', '#');
        this.renderLibrary();
      },
      onOpenPairModal: (video) => this.openPairModal(video),
      onOpenDownloadChat: (video) => this.openDownloadModal({ mode: 'chat_only', targetVideoId: video.id }),
      onProgressSaved: (vid, pos) => {
        const target = this.videos.find((v) => v.id === vid);
        if (target) {
          target.progress = {
            ...target.progress,
            position: pos,
            updated_at: pos > 0 ? Date.now() : 0,
          };
        }
      },
      showToast: (msg) => this.showToast(msg),
    });

    this._bindEvents();
    this.init();
  }

  _setActiveFilter(filter) {
    this.activeFilter = filter;
    document.querySelectorAll('#filter-chips .chip, #mobile-filter-chips .m-chip').forEach((c) => {
      const match = c.dataset.filter === filter;
      c.classList.toggle('active', match);
      if (c.hasAttribute('aria-pressed')) c.setAttribute('aria-pressed', String(match));
    });
    document.getElementById('library-section-title').textContent = FILTER_TITLES[filter] || 'All Streams';
    this.renderLibrary();
  }

  _bindEvents() {
    let searchTimer = null;
    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => this.renderLibrary(), 120);
    });

    this.sortSelect.addEventListener('change', () => {
      this.sortBy = this.sortSelect.value;
      this.renderLibrary();
    });

    document.getElementById('filter-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (chip) this._setActiveFilter(chip.dataset.filter);
    });
    document.getElementById('mobile-filter-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('.m-chip');
      if (chip) this._setActiveFilter(chip.dataset.filter);
    });

    document.getElementById('btn-brand-home').addEventListener('click', () => this.navigateHome());
    document.getElementById('btn-brand-home-mobile').addEventListener('click', () => this.navigateHome());
    document.getElementById('btn-rescan').addEventListener('click', () => this.fetchLibrary(true));
    document.getElementById('btn-new-download').addEventListener('click', () => this.openDownloadModal());
    document.getElementById('btn-mobile-download').addEventListener('click', () => this.openDownloadModal());
    document.getElementById('btn-downloads-drawer').addEventListener('click', () => this.openModal('queue-drawer'));
    document.getElementById('btn-mobile-queue').addEventListener('click', () => this.openModal('queue-drawer'));
    document.getElementById('btn-settings').addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-mobile-settings').addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-dir-settings').addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-health-settings').addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-shortcuts').addEventListener('click', () => this.openModal('shortcuts-modal'));
    document.getElementById('btn-merge-chats').addEventListener('click', () => this.openMergeModal());
    document.getElementById('btn-mobile-merge').addEventListener('click', () => this.openMergeModal());
    document.getElementById('btn-open-local').addEventListener('click', () => document.getElementById('local-video-input').click());
    document.getElementById('btn-mobile-local').addEventListener('click', () => document.getElementById('local-video-input').click());
    document.getElementById('btn-empty-download').addEventListener('click', () => this.openDownloadModal());
    document.getElementById('btn-empty-clear').addEventListener('click', () => {
      this.searchQuery = '';
      this.searchInput.value = '';
      this._setActiveFilter('all');
    });
    document.getElementById('btn-clear-finished').addEventListener('click', () => {
      for (const j of this.jobs) {
        if (j.status !== 'queued' && j.status !== 'running') {
          this.dismissedJobIds.add(j.id);
        }
      }
      this.renderQueue();
    });

    // Local file fallback
    document.getElementById('local-video-input').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) {
        this.libraryView.classList.remove('active');
        this.watch.openLocalVideoFile(file);
      }
      e.target.value = '';
    });
    document.getElementById('local-chat-input').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this.watch.openLocalChatFile(file);
      e.target.value = '';
    });

    let dragDepth = 0;
    const dropOverlay = document.getElementById('drop-overlay');
    window.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        dragDepth++;
        dropOverlay.classList.remove('hidden');
      }
    });
    window.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropOverlay.classList.add('hidden');
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      for (const file of e.dataTransfer?.files || []) {
        if (/\.(mkv|mp4|webm|m4v|mov)$/i.test(file.name)) {
          this.libraryView.classList.remove('active');
          this.watch.openLocalVideoFile(file);
        } else if (file.name.toLowerCase().endsWith('.json')) {
          if (this.watch.isActive) this.watch.openLocalChatFile(file);
          else this.showToast('Open a video first to load a local chat file');
        }
      }
    });

    // Modal closing
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => this.closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop, .drawer-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) this.closeModal(bd.id);
      });
    });

    // Global dropdown / keyboard shortcuts
    document.addEventListener('click', (e) => {
      if (this.openDropdownId && !e.target.closest('.card-dropdown') && !e.target.closest('.card-menu-btn')) {
        this._closeAllDropdowns();
      }
    });
    document.addEventListener('keydown', (e) => {
      const activeDialog = document.querySelector('.modal-backdrop.open, .drawer-backdrop.open');
      if (e.key === 'Tab' && activeDialog) {
        const focusables = Array.from(activeDialog.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'))
          .filter((el) => el.offsetParent !== null);
        if (focusables.length) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }

      const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
      if (e.key === '/' && !this.watch.isActive && !inField) {
        e.preventDefault();
        this.searchInput.focus();
      } else if (e.key === '?' && !inField) {
        e.preventDefault();
        this.openModal('shortcuts-modal');
      } else if (e.key === 'Escape') {
        this._closeAllDropdowns();
        if (activeDialog) {
          document.querySelectorAll('.modal-backdrop.open, .drawer-backdrop.open').forEach((m) => this.closeModal(m.id));
        }
      }
    });

    // Confirm delete modal
    document.getElementById('btn-confirm-delete').addEventListener('click', () => this.confirmDeleteVideo());

    // Merge duration helper
    document.getElementById('merge-duration-helper').addEventListener('change', (e) => {
      const sec = parseFloat(e.target.value || '');
      if (Number.isFinite(sec) && sec > 0) {
        document.getElementById('merge-offset').value = formatTime(sec);
      }
    });

    // Download modal controls
    document.getElementById('btn-probe-url').addEventListener('click', () => this.probeDownloadUrl());
    document.getElementById('dl-url').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.probeDownloadUrl();
      }
    });
    document.getElementById('dl-mode').addEventListener('change', () => this._syncDownloadModalFields());
    document.getElementById('btn-start-download').addEventListener('click', () => this.submitDownload());

    // Pair modal
    document.getElementById('btn-save-pair').addEventListener('click', () => this.savePairModal(false));
    document.getElementById('btn-unpair-chat').addEventListener('click', () => this.savePairModal(true));

    // Merge modal
    document.getElementById('btn-run-merge').addEventListener('click', () => this.runMergeChats());

    // Settings modal
    document.getElementById('btn-save-settings').addEventListener('click', () => this.saveSettings());
  }

  async init() {
    await Promise.all([this.fetchSettings(), this.fetchHealth(), this.fetchLibrary(false), this.fetchDownloads()]);
    this._startQueuePolling();

    const hash = window.location.hash;
    if (hash.startsWith('#watch/')) {
      const vid = hash.slice('#watch/'.length);
      const match = this.videos.find((v) => v.id === vid);
      if (match) this.openWatch(match);
    }
  }

  showToast(msg) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.add('hidden'), 3000);
  }

  _closeAllDropdowns() {
    this.openDropdownId = null;
    document.querySelectorAll('.card-dropdown').forEach((d) => d.classList.add('hidden'));
    document.querySelectorAll('.card-menu-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }

  openModal(id) {
    this.lastFocusedEl = document.activeElement;
    const modal = document.getElementById(id);
    modal.classList.add('open');
    const focusable = modal.querySelector('input:not([type="hidden"]):not(:disabled), select:not(:disabled), button:not(.modal-close):not(:disabled)');
    if (focusable) setTimeout(() => focusable.focus(), 40);
  }

  closeModal(id) {
    const modal = document.getElementById(id);
    modal.classList.remove('open');
    if (this.lastFocusedEl && typeof this.lastFocusedEl.focus === 'function' && document.contains(this.lastFocusedEl)) {
      this.lastFocusedEl.focus();
      this.lastFocusedEl = null;
    }
  }

  navigateHome() {
    if (this.watch.isActive) this.watch.close();
  }

  async fetchHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      const missing = (data.checks || []).filter((c) => !c.ok);
      const banner = document.getElementById('health-banner');
      if (missing.length) {
        document.getElementById('health-banner-text').textContent =
          `Missing or invalid dependencies: ${missing.map((m) => `${m.name} (${m.detail})`).join(', ')}`;
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
      return data;
    } catch (_) {
      return null;
    }
  }

  async fetchSettings() {
    try {
      const res = await fetch('/api/settings');
      this.settings = await res.json();
      document.getElementById('library-dir-chip').textContent = this.settings.download_dir;
      document.getElementById('dl-dest-hint').textContent = `Saves to ${this.settings.download_dir}`;
    } catch (_) {}
  }

  async fetchLibrary(showToastOnDone = false) {
    const rescanBtn = document.getElementById('btn-rescan');
    rescanBtn.disabled = true;
    rescanBtn.classList.add('is-spinning');
    try {
      const res = await fetch('/api/library?rescan=1');
      const data = await res.json();
      this.videos = data.videos || [];
      this.chats = data.chats || [];
      if (data.download_dir) {
        document.getElementById('library-dir-chip').textContent = data.download_dir;
      }
      this.renderLibrary();
      this._scheduleThumbRefreshIfPending();
      if (showToastOnDone) this.showToast(`Library synced (${this.videos.length} videos)`);
    } catch (err) {
      this.showToast(`Library scan failed: ${err.message}`);
    } finally {
      rescanBtn.disabled = false;
      rescanBtn.classList.remove('is-spinning');
    }
  }

  _scheduleThumbRefreshIfPending() {
    clearTimeout(this.thumbPollTimer);
    if (this.videos.some((v) => !v.has_thumb)) {
      this.thumbPollTimer = setTimeout(() => this.fetchLibrary(false), 2500);
    }
  }

  _filteredVideos() {
    let list = this.videos.filter((v) => {
      if (this.searchQuery) {
        const hay = `${v.title} ${v.name}`.toLowerCase();
        if (!hay.includes(this.searchQuery)) return false;
      }
      if (this.activeFilter === 'with_chat') return Boolean(v.chat);
      if (this.activeFilter === 'no_chat') return !v.chat;
      if (this.activeFilter === 'in_progress') return (v.progress?.position || 0) >= 5;
      return true;
    });

    list = [...list];
    if (this.sortBy === 'name') list.sort((a, b) => a.title.localeCompare(b.title));
    else if (this.sortBy === 'duration') list.sort((a, b) => (b.duration || 0) - (a.duration || 0));
    else if (this.sortBy === 'size') list.sort((a, b) => (b.size || 0) - (a.size || 0));
    else list.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    return list;
  }

  renderLibrary() {
    // Continue watching shelf
    const resumable = this.videos
      .filter((v) => (v.progress?.position || 0) >= 5)
      .sort((a, b) => (b.progress?.updated_at || 0) - (a.progress?.updated_at || 0))
      .slice(0, 6);

    if (resumable.length && !this.searchQuery && this.activeFilter === 'all') {
      this.continueShelf.classList.remove('hidden');
      document.getElementById('continue-count').textContent = `${resumable.length} active`;
      this.continueGrid.innerHTML = '';
      for (const v of resumable) {
        this.continueGrid.appendChild(this._buildVideoCard(v, true));
      }
    } else {
      this.continueShelf.classList.add('hidden');
      this.continueGrid.innerHTML = '';
    }

    const items = this._filteredVideos();
    document.getElementById('library-stats').textContent = `${items.length} of ${this.videos.length} streams`;
    this.videoGrid.innerHTML = '';

    if (!items.length) {
      const hasFilters = Boolean(this.searchQuery || this.activeFilter !== 'all');
      document.getElementById('empty-title').textContent = hasFilters ? 'No matching streams' : 'No streams in your vault';
      document.getElementById('empty-desc').textContent = hasFilters
        ? 'Try clearing your search or switching library filters.'
        : 'Download a YouTube or Kick livestream with live chat, or drag and drop a local video file anywhere.';
      document.getElementById('btn-empty-clear').classList.toggle('hidden', !hasFilters);
      document.getElementById('btn-empty-download').classList.toggle('hidden', hasFilters);
      this.emptyState.classList.remove('hidden');
      return;
    }
    this.emptyState.classList.add('hidden');
    for (const v of items) {
      this.videoGrid.appendChild(this._buildVideoCard(v, false));
    }
  }

  _buildVideoCard(video, compact = false) {
    const card = document.createElement('article');
    card.className = `video-card${compact ? ' continue-card' : ''}`;

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'thumb-wrap';

    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'thumb-trigger';
    thumbBtn.setAttribute('aria-label', `Play ${video.title}`);
    thumbBtn.onclick = () => this.openWatch(video);

    if (video.has_thumb) {
      const img = document.createElement('img');
      img.className = 'thumb-img';
      img.loading = 'lazy';
      img.src = `${video.thumb_url}&v=${Math.floor(video.mtime || 0)}`;
      img.alt = '';
      thumbBtn.appendChild(img);
    } else {
      const fb = document.createElement('div');
      fb.className = 'thumb-fallback';
      fb.innerHTML = '<svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 9 15 12 10 15 10 9"/></svg>';
      thumbBtn.appendChild(fb);
    }
    thumbWrap.appendChild(thumbBtn);

    const scrim = document.createElement('div');
    scrim.className = 'thumb-scrim';
    thumbWrap.appendChild(scrim);

    const overlay = document.createElement('div');
    overlay.className = 'thumb-overlay';
    overlay.innerHTML = '<div class="play-circle"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 5.14v14l11-7-11-7z"/></svg></div>';
    thumbWrap.appendChild(overlay);

    const chatBadge = document.createElement('span');
    chatBadge.className = `thumb-chat-badge ${video.chat ? 'has-chat' : 'no-chat'}`;
    chatBadge.textContent = video.chat ? 'Chat' : 'No Chat';
    thumbWrap.appendChild(chatBadge);

    if (video.duration > 0) {
      const durBadge = document.createElement('span');
      durBadge.className = 'duration-badge';
      durBadge.textContent = formatTime(video.duration);
      thumbWrap.appendChild(durBadge);
    }

    const pos = video.progress?.position || 0;
    const totalDur = video.duration || video.progress?.duration || 0;
    if (pos >= 5 && totalDur > 0) {
      const track = document.createElement('div');
      track.className = 'card-progress-track';
      const fill = document.createElement('div');
      fill.className = 'card-progress-fill';
      fill.style.width = `${Math.min(100, Math.max(2, (pos / totalDur) * 100))}%`;
      track.appendChild(fill);
      thumbWrap.appendChild(track);
    }

    if (compact && pos >= 5) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'card-remove-cw';
      removeBtn.title = 'Remove from Continue Watching';
      removeBtn.setAttribute('aria-label', `Remove ${video.title} from Continue Watching`);
      removeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
      removeBtn.onclick = (e) => {
        e.stopPropagation();
        this.clearVideoProgress(video);
      };
      thumbWrap.appendChild(removeBtn);
    }

    card.appendChild(thumbWrap);

    const body = document.createElement('div');
    body.className = 'card-body';

    const info = document.createElement('div');
    info.className = 'card-info';

    const titleBtn = document.createElement('button');
    titleBtn.type = 'button';
    titleBtn.className = 'card-title-btn';
    titleBtn.textContent = video.title;
    titleBtn.title = video.name;
    titleBtn.onclick = () => this.openWatch(video);
    info.appendChild(titleBtn);

    const meta = document.createElement('div');
    meta.className = 'card-meta';
    if (compact && pos >= 5) {
      const p = document.createElement('span');
      p.className = 'meta-pill resume-pill';
      p.textContent = `Resume ${formatTime(pos)}`;
      meta.appendChild(p);
    }
    if (video.height) {
      const res = document.createElement('span');
      res.className = 'meta-pill';
      res.textContent = `${video.height}p${video.fps ? video.fps : ''}`;
      meta.appendChild(res);
    }
    if (video.vcodec && !compact) {
      const cod = document.createElement('span');
      cod.className = 'meta-pill';
      cod.textContent = video.vcodec.toUpperCase();
      meta.appendChild(cod);
    }
    const sz = document.createElement('span');
    sz.textContent = formatBytes(video.size);
    meta.appendChild(sz);

    info.appendChild(meta);
    body.appendChild(info);

    if (!compact) {
      const menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'card-menu-btn';
      menuBtn.title = 'More options';
      menuBtn.setAttribute('aria-label', `More options for ${video.title}`);
      menuBtn.setAttribute('aria-haspopup', 'menu');
      menuBtn.setAttribute('aria-expanded', 'false');
      menuBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>';

      const dropdown = document.createElement('div');
      dropdown.className = 'card-dropdown hidden';
      dropdown.setAttribute('role', 'menu');
      dropdown.innerHTML = `
        <button type="button" role="menuitem" class="dropdown-item" data-act="pair">Pair Chat File</button>
        <button type="button" role="menuitem" class="dropdown-item" data-act="dl-chat">Download Chat for Video</button>
        ${pos >= 5 ? '<button type="button" role="menuitem" class="dropdown-item" data-act="clear-progress">Remove from Continue Watching</button>' : ''}
        <button type="button" role="menuitem" class="dropdown-item danger" data-act="delete">Delete Media</button>
      `;

      menuBtn.onclick = (e) => {
        e.stopPropagation();
        const wasHidden = dropdown.classList.contains('hidden');
        this._closeAllDropdowns();
        if (wasHidden) {
          dropdown.classList.remove('hidden');
          menuBtn.setAttribute('aria-expanded', 'true');
          this.openDropdownId = video.id;
        }
      };

      dropdown.onclick = (e) => {
        e.stopPropagation();
        const item = e.target.closest('[data-act]');
        if (!item) return;
        const act = item.dataset.act;
        this._closeAllDropdowns();
        if (act === 'pair') this.openPairModal(video);
        else if (act === 'dl-chat') this.openDownloadModal({ mode: 'chat_only', targetVideoId: video.id });
        else if (act === 'clear-progress') this.clearVideoProgress(video);
        else if (act === 'delete') this.deleteVideo(video);
      };

      body.appendChild(menuBtn);
      card.appendChild(dropdown);
    }

    card.appendChild(body);
    return card;
  }

  openWatch(video) {
    this.libraryView.classList.remove('active');
    window.history.replaceState(null, '', `#watch/${video.id}`);
    this.watch.openLibraryVideo(video);
  }

  async clearVideoProgress(video) {
    try {
      const res = await fetch(`/api/history?id=${encodeURIComponent(video.id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Request failed');
      video.progress = {
        position: 0,
        duration: video.duration || 0,
        updated_at: 0,
      };
      this.renderLibrary();
      this.showToast('Removed from Continue Watching');
    } catch (_) {
      this.showToast('Failed to remove progress');
    }
  }

  deleteVideo(video) {
    this.pendingDeleteVideo = video;
    document.getElementById('confirm-modal-message').textContent = `Delete "${video.title}" from your library?`;
    const chatWrap = document.getElementById('confirm-chat-wrap');
    const chatCheckbox = document.getElementById('confirm-delete-chat');
    chatWrap.classList.toggle('hidden', !video.chat);
    chatCheckbox.checked = Boolean(video.chat);
    this.openModal('confirm-modal');
  }

  async confirmDeleteVideo() {
    const video = this.pendingDeleteVideo;
    if (!video) return;
    const btn = document.getElementById('btn-confirm-delete');
    const deleteChat = video.chat && document.getElementById('confirm-delete-chat').checked;
    btn.disabled = true;
    btn.textContent = 'Deleting...';
    try {
      const res = await fetch(`/api/media?id=${encodeURIComponent(video.id)}&delete_chat=${deleteChat ? '1' : '0'}`, { method: 'DELETE' });
      if (res.ok) {
        this.closeModal('confirm-modal');
        this.pendingDeleteVideo = null;
        this.showToast('Deleted from library');
        this.fetchLibrary(false);
      } else {
        this.showToast('Delete failed');
      }
    } catch (_) {
      this.showToast('Delete failed');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Delete';
    }
  }

  // ---------------- Download Modal & Queue ----------------
  openDownloadModal(opts = {}) {
    document.getElementById('dl-url').value = opts.url || '';
    document.getElementById('dl-mode').value = opts.mode || 'video_chat';
    document.getElementById('dl-format').value = this.settings?.yt_format || 'mkv';
    const qMatch = (this.settings?.yt_quality || '').match(/height<=(\d+)/);
    const dlQSel = document.getElementById('dl-quality');
    dlQSel.value = qMatch && Array.from(dlQSel.options).some((o) => o.value === qMatch[1]) ? qMatch[1] : 'best';
    document.getElementById('probe-preview').classList.add('hidden');
    document.getElementById('dl-error').classList.add('hidden');

    const targetSelect = document.getElementById('dl-target-video');
    targetSelect.innerHTML = '<option value="">Save standalone chat file</option>';
    for (const v of this.videos) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.title;
      targetSelect.appendChild(opt);
    }
    targetSelect.value = opts.targetVideoId || '';
    this._syncDownloadModalFields();
    this.openModal('download-modal');
    setTimeout(() => document.getElementById('dl-url').focus(), 50);
  }

  _syncDownloadModalFields() {
    const mode = document.getElementById('dl-mode').value;
    const isChatOnly = mode === 'chat_only';
    document.getElementById('dl-quality-group').classList.toggle('hidden', isChatOnly);
    document.getElementById('dl-format-group').classList.toggle('hidden', isChatOnly);
    document.getElementById('dl-target-group').classList.toggle('hidden', !isChatOnly);
  }

  async probeDownloadUrl() {
    const url = document.getElementById('dl-url').value.trim();
    const errEl = document.getElementById('dl-error');
    const preview = document.getElementById('probe-preview');
    errEl.classList.add('hidden');
    if (!url) {
      errEl.textContent = 'Please paste a YouTube or Kick URL first.';
      errEl.classList.remove('hidden');
      return;
    }

    const btn = document.getElementById('btn-probe-url');
    btn.disabled = true;
    btn.textContent = 'Checking...';
    try {
      const res = await fetch('/api/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Probe failed');

      document.getElementById('probe-thumb').src = data.thumbnail || '';
      document.getElementById('probe-platform').textContent = `${data.platform.toUpperCase()} · ${data.has_live_chat ? 'Chat Available' : 'No Live Chat Found'}`;
      document.getElementById('probe-title').textContent = data.title;
      document.getElementById('probe-meta').textContent = [data.uploader, data.duration ? formatTime(data.duration) : ''].filter(Boolean).join(' · ');
      preview.classList.remove('hidden');

      const qSel = document.getElementById('dl-quality');
      qSel.innerHTML = '<option value="best">Best Available</option>';
      for (const h of data.qualities || []) {
        const opt = document.createElement('option');
        opt.value = String(h);
        opt.textContent = `${h}p`;
        qSel.appendChild(opt);
      }
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      preview.classList.add('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Fetch Info';
    }
  }

  async submitDownload() {
    const url = document.getElementById('dl-url').value.trim();
    const mode = document.getElementById('dl-mode').value;
    const quality = document.getElementById('dl-quality').value;
    const format = document.getElementById('dl-format').value;
    const targetVideoId = document.getElementById('dl-target-video').value || null;
    const title = document.getElementById('probe-title').textContent || '';
    const errEl = document.getElementById('dl-error');

    errEl.classList.add('hidden');
    if (!url) {
      errEl.textContent = 'Please paste a YouTube or Kick URL.';
      errEl.classList.remove('hidden');
      return;
    }

    const btn = document.getElementById('btn-start-download');
    btn.disabled = true;
    btn.textContent = 'Adding...';
    try {
      const res = await fetch('/api/downloads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, mode, quality, format, title, target_video_id: targetVideoId }),
      });
      const data = await res.json();
      if (!res.ok) {
        errEl.textContent = data.error || 'Failed to enqueue download';
        errEl.classList.remove('hidden');
        return;
      }
      this.closeModal('download-modal');
      this.openModal('queue-drawer');
      this.fetchDownloads();
      this.showToast('Download queued');
    } catch (err) {
      errEl.textContent = err.message || 'Failed to enqueue download';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add to Queue';
    }
  }

  async fetchDownloads() {
    try {
      const res = await fetch('/api/downloads');
      const data = await res.json();
      this.jobs = data.jobs || [];

      let completedNow = false;
      for (const job of this.jobs) {
        const prev = this.lastJobStates.get(job.id);
        if (prev && prev !== 'completed' && job.status === 'completed') {
          completedNow = true;
        }
        this.lastJobStates.set(job.id, job.status);
      }
      if (completedNow) {
        this.fetchLibrary(false);
        this.showToast('Download completed and added to library');
      }

      const activeCount = this.jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;
      this.queueBadge.textContent = String(activeCount);
      this.queueBadge.classList.toggle('hidden', activeCount === 0);
      if (this.mobileQueueBadge) {
        this.mobileQueueBadge.textContent = String(activeCount);
        this.mobileQueueBadge.classList.toggle('hidden', activeCount === 0);
      }
      this.renderQueue();
    } catch (_) {}
  }

  _startQueuePolling() {
    this.queuePollTimer = setInterval(() => {
      const hasActive = this.jobs.some((j) => j.status === 'queued' || j.status === 'running');
      const drawerOpen = document.getElementById('queue-drawer').classList.contains('open');
      if (hasActive || drawerOpen) {
        this.fetchDownloads();
      }
    }, 1200);
  }

  _createJobCard(job) {
    const card = document.createElement('div');
    card.className = 'job-card';
    card.dataset.jobId = job.id;
    card.innerHTML = `
      <div class="job-head">
        <div class="job-title"></div>
        <span class="job-status"></span>
      </div>
      <div class="job-bar-track"><div class="job-bar-fill"></div></div>
      <div class="job-meta">
        <span class="job-meta-left"></span>
        <span class="job-meta-right"></span>
      </div>
      <div class="form-error hidden"></div>
      <div class="job-actions hidden">
        <button type="button" class="btn btn-ghost btn-sm job-log-btn"></button>
        <button type="button" class="btn btn-ghost btn-sm job-cancel-btn"></button>
      </div>
      <div class="job-logs hidden"></div>
    `;

    card.querySelector('.job-log-btn').onclick = () => {
      if (this.expandedLogJobIds.has(job.id)) this.expandedLogJobIds.delete(job.id);
      else this.expandedLogJobIds.add(job.id);
      this.renderQueue();
    };
    card.querySelector('.job-cancel-btn').onclick = async () => {
      if (this.confirmCancelJobId !== job.id) {
        this.confirmCancelJobId = job.id;
        this.renderQueue();
        return;
      }
      this.confirmCancelJobId = null;
      await fetch('/api/downloads/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: job.id }),
      });
      this.fetchDownloads();
    };
    return card;
  }

  _updateJobCard(card, job) {
    card.querySelector('.job-title').textContent = job.title || job.url;
    const status = card.querySelector('.job-status');
    status.className = `job-status ${job.status}`;
    status.textContent = job.status.toUpperCase();

    const fill = card.querySelector('.job-bar-fill');
    const isIndet = Boolean(job.indeterminate && job.status === 'running');
    fill.className = `job-bar-fill${isIndet ? ' indeterminate' : ''}`;
    const barPct = isIndet && (job.progress || 0) <= 0 ? 100 : (job.progress || 0);
    fill.style.width = `${barPct}%`;

    card.querySelector('.job-meta-left').textContent = [job.phase, job.speed, job.eta ? `ETA ${job.eta}` : ''].filter(Boolean).join(' · ');
    card.querySelector('.job-meta-right').textContent = isIndet && (job.progress || 0) <= 0 ? 'Working...' : `${(job.progress || 0).toFixed(1)}%`;

    const errEl = card.querySelector('.form-error');
    errEl.classList.toggle('hidden', !job.error);
    if (job.error) errEl.textContent = job.error;

    const hasLogs = Array.isArray(job.logs) && job.logs.length > 0;
    const isRunning = job.status === 'queued' || job.status === 'running';
    const actionsEl = card.querySelector('.job-actions');
    actionsEl.classList.toggle('hidden', !hasLogs && !isRunning);

    const logBtn = card.querySelector('.job-log-btn');
    const isExpanded = this.expandedLogJobIds.has(job.id);
    logBtn.classList.toggle('hidden', !hasLogs);
    if (hasLogs) {
      logBtn.setAttribute('aria-expanded', String(isExpanded));
      logBtn.textContent = isExpanded ? 'Hide log' : `Show log (${job.logs.length})`;
    }

    const cancelBtn = card.querySelector('.job-cancel-btn');
    cancelBtn.classList.toggle('hidden', !isRunning);
    if (isRunning) {
      const isConfirming = this.confirmCancelJobId === job.id;
      cancelBtn.className = `btn btn-sm job-cancel-btn ${isConfirming ? 'btn-danger' : 'btn-ghost'}`;
      cancelBtn.textContent = isConfirming ? 'Confirm Cancel' : 'Cancel';
    }

    const logBox = card.querySelector('.job-logs');
    const showLogs = hasLogs && isExpanded;
    logBox.classList.toggle('hidden', !showLogs);
    if (showLogs) {
      const wasAtBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 20;
      const nextText = job.logs.join('\n');
      if (logBox.textContent !== nextText) {
        logBox.textContent = nextText;
        if (wasAtBottom) logBox.scrollTop = logBox.scrollHeight;
      }
    }
  }

  renderQueue() {
    const listEl = document.getElementById('queue-list');
    const clearBtn = document.getElementById('btn-clear-finished');
    const visibleJobs = this.jobs.filter((j) => !this.dismissedJobIds.has(j.id));
    const hasFinished = visibleJobs.some((j) => j.status !== 'queued' && j.status !== 'running');
    if (clearBtn) clearBtn.classList.toggle('hidden', !hasFinished);

    if (!visibleJobs.length) {
      listEl.innerHTML = '<div class="chat-empty">No downloads in queue yet.</div>';
      return;
    }

    const emptyEl = listEl.querySelector('.chat-empty');
    if (emptyEl) emptyEl.remove();

    const visibleIds = new Set(visibleJobs.map((j) => j.id));
    for (const existing of Array.from(listEl.children)) {
      if (!visibleIds.has(existing.dataset.jobId)) {
        existing.remove();
      }
    }

    for (const job of visibleJobs) {
      let card = listEl.querySelector(`.job-card[data-job-id="${job.id}"]`);
      if (!card) {
        card = this._createJobCard(job);
        listEl.appendChild(card);
      }
      this._updateJobCard(card, job);
    }
  }

  // ---------------- Pair & Merge Chats ----------------
  openPairModal(video) {
    this.pairingVideo = video;
    document.getElementById('pair-video-name').textContent = video.name;
    const sel = document.getElementById('pair-chat-select');
    const emptyHint = document.getElementById('pair-empty-hint');
    const saveBtn = document.getElementById('btn-save-pair');
    sel.innerHTML = '<option value="">-- Select chat file --</option>';
    for (const c of this.chats) {
      const opt = document.createElement('option');
      opt.value = c.rel_path;
      opt.textContent = `${c.name} (${formatBytes(c.size)})`;
      sel.appendChild(opt);
    }
    sel.value = video.chat?.rel_path || '';
    const noChats = this.chats.length === 0;
    emptyHint.classList.toggle('hidden', !noChats);
    saveBtn.disabled = noChats;
    this.openModal('pair-modal');
  }

  async savePairModal(detach) {
    if (!this.pairingVideo) return;
    const chatRel = detach ? null : (document.getElementById('pair-chat-select').value || null);
    const btn = document.getElementById(detach ? 'btn-unpair-chat' : 'btn-save-pair');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = detach ? 'Detaching...' : 'Saving...';
    try {
      const res = await fetch('/api/pair-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_id: this.pairingVideo.id, chat_rel_path: chatRel }),
      });
      if (res.ok) {
        this.closeModal('pair-modal');
        await this.fetchLibrary(false);
        if (this.watch.isActive && this.watch.activeVideo?.id === this.pairingVideo.id) {
          const updated = this.videos.find((v) => v.id === this.pairingVideo.id);
          if (updated) await this.watch.refreshPairedChat(updated);
        }
        this.showToast(detach ? 'Chat detached' : 'Chat paired');
      } else {
        this.showToast('Failed to update pairing');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  openMergeModal() {
    const p1 = document.getElementById('merge-part1');
    const p2 = document.getElementById('merge-part2');
    const tv = document.getElementById('merge-target-video');
    const helper = document.getElementById('merge-duration-helper');
    const emptyHint = document.getElementById('merge-empty-hint');
    const runBtn = document.getElementById('btn-run-merge');

    document.getElementById('merge-status').classList.add('hidden');
    document.getElementById('merge-offset').value = '';
    p1.innerHTML = '';
    p2.innerHTML = '';
    tv.innerHTML = '<option value="">Save as merged.chat.json</option>';
    helper.innerHTML = '<option value="">-- Pick Part 1 video --</option>';

    for (const c of this.chats) {
      const label = `${c.name} (${formatBytes(c.size)})`;
      p1.add(new Option(label, c.rel_path));
      p2.add(new Option(label, c.rel_path));
    }
    if (this.chats.length >= 2) p2.selectedIndex = 1;

    for (const v of this.videos) {
      tv.add(new Option(v.title, v.id));
      if (v.duration > 0) {
        helper.add(new Option(`${v.title} (${formatTime(v.duration)})`, String(Math.round(v.duration))));
      }
    }

    const tooFew = this.chats.length < 2;
    emptyHint.classList.toggle('hidden', !tooFew);
    runBtn.disabled = tooFew;
    this.openModal('merge-modal');
  }

  async runMergeChats() {
    const statusEl = document.getElementById('merge-status');
    statusEl.classList.add('hidden');
    const part1 = document.getElementById('merge-part1').value;
    const part2 = document.getElementById('merge-part2').value;
    const offsetSec = parseOffsetSeconds(document.getElementById('merge-offset').value);
    const targetVideoId = document.getElementById('merge-target-video').value || null;

    if (!part1 || !part2) {
      statusEl.textContent = 'Select two chat files to merge.';
      statusEl.classList.remove('hidden');
      return;
    }
    if (part1 === part2) {
      statusEl.textContent = 'Part 1 and Part 2 must be different chat files.';
      statusEl.classList.remove('hidden');
      return;
    }
    if (!Number.isFinite(offsetSec) || offsetSec < 0) {
      statusEl.textContent = 'Enter a valid offset in HH:MM:SS or seconds (e.g. 2:23:24 or 8604).';
      statusEl.classList.remove('hidden');
      return;
    }

    const btn = document.getElementById('btn-run-merge');
    btn.disabled = true;
    btn.textContent = 'Merging...';
    try {
      const res = await fetch('/api/merge-chats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          part1_rel_path: part1,
          part2_rel_path: part2,
          offset_sec: offsetSec,
          target_video_id: targetVideoId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        statusEl.textContent = data.error || 'Merge failed';
        statusEl.classList.remove('hidden');
        return;
      }
      this.closeModal('merge-modal');
      await this.fetchLibrary(false);
      this.showToast(`Merged ${data.count.toLocaleString()} messages into ${data.rel_path}`);
    } catch (err) {
      statusEl.textContent = err.message || 'Merge failed';
      statusEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Merge Chats';
    }
  }

  // ---------------- Settings (.env) ----------------
  async openSettingsModal() {
    const [, health] = await Promise.all([this.fetchSettings(), this.fetchHealth()]);
    const env = this.settings?.env || {};
    document.getElementById('set-download-dir').value = env.DOWNLOAD_DIR || '';
    const qSel = document.getElementById('set-yt-quality');
    qSel.querySelectorAll('option[data-custom]').forEach((o) => o.remove());
    if (env.YT_QUALITY && !Array.from(qSel.options).some((o) => o.value === env.YT_QUALITY)) {
      const customOpt = new Option(`Custom (${env.YT_QUALITY})`, env.YT_QUALITY);
      customOpt.dataset.custom = '1';
      qSel.add(customOpt);
    }
    qSel.value = env.YT_QUALITY || 'bestvideo+bestaudio/best';
    document.getElementById('set-yt-format').value = env.YT_FORMAT || 'mkv';
    document.getElementById('set-yt-frags').value = env.YT_CONCURRENT_FRAGMENTS || '4';
    document.getElementById('set-kick-workers').value = env.KICK_CHAT_WORKERS || '1';
    document.getElementById('set-kick-delay').value = env.KICK_REQUEST_DELAY || '0.25';
    document.getElementById('set-thumb-seek').value = env.THUMBNAIL_SEEK_SEC || '120';
    const cbSel = document.getElementById('set-yt-cookies-browser');
    cbSel.querySelectorAll('option[data-custom]').forEach((o) => o.remove());
    if (env.YT_COOKIES_FROM_BROWSER && !Array.from(cbSel.options).some((o) => o.value === env.YT_COOKIES_FROM_BROWSER)) {
      const customCbOpt = new Option(`Custom (${env.YT_COOKIES_FROM_BROWSER})`, env.YT_COOKIES_FROM_BROWSER);
      customCbOpt.dataset.custom = '1';
      cbSel.add(customCbOpt);
    }
    cbSel.value = env.YT_COOKIES_FROM_BROWSER || '';
    document.getElementById('set-yt-cookies-file').value = env.YT_COOKIES_FILE || '';
    document.getElementById('settings-status').classList.add('hidden');
    const healthGrid = document.getElementById('settings-health');
    healthGrid.innerHTML = '';
    for (const c of health?.checks || []) {
      if (c.name === 'download_dir' && c.ok) continue;
      const pill = document.createElement('span');
      pill.className = `health-pill ${c.ok ? 'ok' : 'fail'}`;
      pill.title = c.detail || '';
      pill.textContent = c.ok ? `${c.name}: ${c.version}` : `${c.name}: missing`;
      healthGrid.appendChild(pill);
    }
    this.openModal('settings-modal');
  }

  async saveSettings() {
    const statusEl = document.getElementById('settings-status');
    statusEl.classList.add('hidden');
    const payload = {
      DOWNLOAD_DIR: document.getElementById('set-download-dir').value.trim(),
      YT_QUALITY: document.getElementById('set-yt-quality').value.trim(),
      YT_FORMAT: document.getElementById('set-yt-format').value,
      YT_CONCURRENT_FRAGMENTS: document.getElementById('set-yt-frags').value,
      KICK_CHAT_WORKERS: document.getElementById('set-kick-workers').value,
      KICK_REQUEST_DELAY: document.getElementById('set-kick-delay').value,
      THUMBNAIL_SEEK_SEC: document.getElementById('set-thumb-seek').value,
      YT_COOKIES_FROM_BROWSER: document.getElementById('set-yt-cookies-browser').value.trim(),
      YT_COOKIES_FILE: document.getElementById('set-yt-cookies-file').value.trim(),
    };

    const btn = document.getElementById('btn-save-settings');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ env: payload }),
      });
      const data = await res.json();
      if (!res.ok) {
        statusEl.textContent = data.error || 'Failed to save settings';
        statusEl.classList.remove('hidden');
        return;
      }
      this.settings = data;
      this.closeModal('settings-modal');
      this.fetchLibrary(false);
      this.showToast('Saved .env settings');
    } catch (err) {
      statusEl.textContent = err.message || 'Failed to save settings';
      statusEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Settings';
    }
  }
}

window.app = new StreamVaultApp();
