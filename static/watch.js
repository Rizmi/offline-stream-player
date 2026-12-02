/** Theater Watch view controller: range playback, server+local resume, auto-hiding HUD. */

import { ChatController } from '/chat.js';

const LOCAL_POS_KEY = 'offline_player_positions';

export class WatchController {
  constructor({ onExit, onOpenPairModal, onOpenDownloadChat, onProgressSaved, showToast }) {
    this.onExit = onExit;
    this.onOpenPairModal = onOpenPairModal;
    this.onOpenDownloadChat = onOpenDownloadChat;
    this.onProgressSaved = onProgressSaved;
    this.showToast = showToast;

    this.viewEl = document.getElementById('watch-view');
    this.stageEl = document.getElementById('watch-stage');
    this.hudEl = document.getElementById('watch-hud');
    this.player = document.getElementById('video-player');
    this.endedOverlayEl = document.getElementById('watch-ended-overlay');
    this.titleEl = document.getElementById('watch-title');
    this.metaEl = document.getElementById('watch-meta');
    this.speedSelect = document.getElementById('speed-select');
    this.chatLabelEl = document.getElementById('hud-chat-label');
    this.toggleChatBtn = document.getElementById('btn-hud-toggle-chat');
    this.fullscreenBtn = document.getElementById('btn-hud-fullscreen');
    this.fullscreenLabelEl = document.getElementById('hud-fullscreen-label');
    this.chatSidebar = document.getElementById('chat-sidebar');
    this.resizerEl = document.getElementById('watch-resizer');

    this.chat = new ChatController({
      containerEl: document.getElementById('chat-messages'),
      countEl: document.getElementById('chat-count-label'),
      pausedPillEl: document.getElementById('chat-paused-pill'),
      imagesBtnEl: document.getElementById('btn-hud-images'),
      imagesLabelEl: document.getElementById('hud-images-label'),
      syncBtnEl: document.getElementById('btn-chat-sync'),
      syncBarEl: document.getElementById('chat-sync-bar'),
      syncInputEl: document.getElementById('chat-sync-input'),
      syncResetEl: document.getElementById('btn-chat-sync-reset'),
      onSeek: (sec) => {
        this.player.currentTime = sec;
      },
      onOffsetChange: (offsetSec) => {
        if (this.activeVideo) {
          this.activeVideo.chat_offset = offsetSec;
          fetch('/api/chat-offset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ video_id: this.activeVideo.id, offset_sec: offsetSec }),
          }).catch(() => this.showToast('Failed to save chat sync offset'));
        }
      },
      onRequestPair: () => {
        if (this.activeVideo) this.onOpenPairModal(this.activeVideo);
      },
      onRequestDownloadChat: () => {
        if (this.activeVideo && this.onOpenDownloadChat) this.onOpenDownloadChat(this.activeVideo);
      },
      onRequestLocalChat: () => {
        document.getElementById('local-chat-input').click();
      },
    });

    this.activeVideo = null;
    this.activeLocalKey = null;
    this.objectUrl = null;
    this.isRestoring = false;
    this.pendingRestoreTime = 0;
    this.restoreFallbackTimer = null;
    this.autoPlayPending = false;
    this.lastSavedWall = 0;
    this.hudHideTimer = null;
    this.isActive = false;
    this.pseudoFullscreen = false;

    this._bindEvents();
    this._restoreSidebarSize();
  }

  _bindEvents() {
    document.getElementById('btn-back-library').addEventListener('click', () => this.close());
    document.getElementById('btn-hud-images').addEventListener('click', () => this.chat.toggleExternalImages());
    document.getElementById('btn-hud-pair-chat').addEventListener('click', () => {
      if (this.activeVideo) {
        this.onOpenPairModal(this.activeVideo);
      } else {
        document.getElementById('local-chat-input').click();
      }
    });
    this.toggleChatBtn.addEventListener('click', () => this.toggleChat());
    this.fullscreenBtn.addEventListener('click', () => this.toggleFullscreen());

    document.addEventListener('fullscreenchange', () => this._syncFullscreenUI());
    document.addEventListener('webkitfullscreenchange', () => this._syncFullscreenUI());

    this.speedSelect.addEventListener('change', () => {
      this.player.playbackRate = parseFloat(this.speedSelect.value) || 1;
    });

    // Auto-hide HUD on mouse idle & reveal on touch
    this.stageEl.addEventListener('mousemove', () => this.showHudTemporarily());
    this.stageEl.addEventListener('mouseenter', () => this.showHudTemporarily());
    this.stageEl.addEventListener('mouseleave', () => this.hideHudNow());
    this.stageEl.addEventListener('touchstart', () => this.showHudTemporarily(), { passive: true });
    this.hudEl.addEventListener('mouseleave', () => this.showHudTemporarily());

    // Resizable chat sidebar (pointer events for mouse + touch, both portrait & landscape)
    let dragging = false;
    let activePointerId = null;

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      activePointerId = null;
      this.resizerEl.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    this.resizerEl.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      activePointerId = e.pointerId;
      this.resizerEl.classList.add('dragging');
      if (this.resizerEl.setPointerCapture) {
        try { this.resizerEl.setPointerCapture(e.pointerId); } catch (_) {}
      }
      const isCol = getComputedStyle(this.viewEl).flexDirection === 'column';
      document.body.style.cursor = isCol ? 'row-resize' : 'col-resize';
      document.body.style.userSelect = 'none';
    });

    const handleMove = (e) => {
      if (!dragging) return;
      if (activePointerId !== null && e.pointerId !== undefined && e.pointerId !== activePointerId) return;
      const rect = this.viewEl.getBoundingClientRect();
      const isCol = getComputedStyle(this.viewEl).flexDirection === 'column';
      if (isCol) {
        const totalH = rect.height;
        const nextH = Math.round(rect.bottom - e.clientY);
        const minH = 130;
        const maxH = Math.max(minH, Math.round(totalH * 0.78));
        const clamped = Math.max(minH, Math.min(maxH, nextH));
        this.chatSidebar.style.width = '';
        this.chatSidebar.style.height = `${clamped}px`;
        localStorage.setItem('yt_chat_height', String(clamped));
      } else {
        const totalW = rect.width;
        const nextW = Math.round(rect.right - e.clientX);
        const minW = Math.min(240, Math.round(totalW * 0.45));
        const maxW = Math.max(minW, Math.round(totalW * 0.65));
        const clamped = Math.max(minW, Math.min(maxW, nextW));
        this.chatSidebar.style.height = '';
        this.chatSidebar.style.width = `${clamped}px`;
        localStorage.setItem('yt_chat_width', String(clamped));
      }
    };

    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => this._restoreSidebarSize());

    // Media events & robust seekable resume
    this.player.addEventListener('loadedmetadata', () => {
      if (this.isRestoring) this._tryRestorePosition();
      else this._startAutoPlayIfPending();
    });
    this.player.addEventListener('loadeddata', () => {
      if (this.isRestoring) this._tryRestorePosition();
    });
    this.player.addEventListener('canplay', () => {
      if (this.isRestoring) {
        this._tryRestorePosition();
        if (!this.restoreFallbackTimer) {
          const expectedId = this.activeVideo?.id || this.activeLocalKey;
          this.restoreFallbackTimer = setTimeout(() => {
            this.restoreFallbackTimer = null;
            const currentId = this.activeVideo?.id || this.activeLocalKey;
            if (!this.isRestoring || currentId !== expectedId) return;
            if (this.pendingRestoreTime > 0 && Math.abs(this.player.currentTime - this.pendingRestoreTime) > 12) {
              try { this.player.currentTime = this.pendingRestoreTime; } catch (_) {}
            }
            this.isRestoring = false;
            this.pendingRestoreTime = 0;
            this.chat.resync(this.player.currentTime);
            this._startAutoPlayIfPending();
          }, 800);
        }
      } else {
        this._startAutoPlayIfPending();
      }
    });

    this.player.addEventListener('seeked', () => {
      if (this.isRestoring) {
        if (Math.abs(this.player.currentTime - this.pendingRestoreTime) <= 12) {
          if (this.restoreFallbackTimer) {
            clearTimeout(this.restoreFallbackTimer);
            this.restoreFallbackTimer = null;
          }
          this.isRestoring = false;
          this.pendingRestoreTime = 0;
          this.chat.resync(this.player.currentTime);
          this._startAutoPlayIfPending();
        } else {
          this._tryRestorePosition();
        }
        return;
      }
      this.chat.resync(this.player.currentTime);
      this.saveProgress(true);
    });

    this.player.addEventListener('timeupdate', () => {
      this.saveProgress(false);
      this.chat.onTimeUpdate(this.player.currentTime);
    });

    document.getElementById('btn-ended-replay').addEventListener('click', () => {
      this.endedOverlayEl.classList.add('hidden');
      this.player.currentTime = 0;
      this.player.play().catch(() => {});
    });
    document.getElementById('btn-ended-library').addEventListener('click', () => this.close());

    this.resizerEl.addEventListener('keydown', (e) => {
      const isCol = getComputedStyle(this.viewEl).flexDirection === 'column';
      const step = e.shiftKey ? 48 : 24;
      let delta = 0;
      if (isCol) {
        if (e.key === 'ArrowUp') delta = step;
        else if (e.key === 'ArrowDown') delta = -step;
      } else {
        if (e.key === 'ArrowLeft') delta = step;
        else if (e.key === 'ArrowRight') delta = -step;
      }
      if (!delta) return;
      e.preventDefault();
      const rect = this.viewEl.getBoundingClientRect();
      if (isCol) {
        const minH = 130;
        const maxH = Math.max(minH, Math.round(rect.height * 0.78));
        const curH = this.chatSidebar.getBoundingClientRect().height;
        const clamped = Math.max(minH, Math.min(maxH, Math.round(curH + delta)));
        this.chatSidebar.style.height = `${clamped}px`;
        localStorage.setItem('yt_chat_height', String(clamped));
      } else {
        const minW = Math.min(240, Math.round(rect.width * 0.45));
        const maxW = Math.max(minW, Math.round(rect.width * 0.65));
        const curW = this.chatSidebar.getBoundingClientRect().width;
        const clamped = Math.max(minW, Math.min(maxW, Math.round(curW + delta)));
        this.chatSidebar.style.width = `${clamped}px`;
        localStorage.setItem('yt_chat_width', String(clamped));
      }
    });

    this.player.addEventListener('play', () => {
      this.endedOverlayEl.classList.add('hidden');
    });
    this.player.addEventListener('pause', () => this.saveProgress(true));
    this.player.addEventListener('ended', () => {
      this._clearProgress();
      this.endedOverlayEl.classList.remove('hidden');
    });
    window.addEventListener('pagehide', () => this.saveProgress(true));

    document.addEventListener('keydown', (e) => {
      if (!this.isActive) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          if (this.player.paused) this.player.play();
          else this.player.pause();
          break;
        case 'arrowleft':
          e.preventDefault();
          this.player.currentTime = Math.max(0, this.player.currentTime - 5);
          break;
        case 'arrowright':
          e.preventDefault();
          this.player.currentTime = Math.min(this.player.duration || Infinity, this.player.currentTime + 5);
          break;
        case 'j':
          e.preventDefault();
          this.player.currentTime = Math.max(0, this.player.currentTime - 10);
          break;
        case 'l':
          e.preventDefault();
          this.player.currentTime = Math.min(this.player.duration || Infinity, this.player.currentTime + 10);
          break;
        case 'm':
          this.player.muted = !this.player.muted;
          break;
        case 'f':
          e.preventDefault();
          this.toggleFullscreen();
          break;
        case 'c':
          this.toggleChat();
          break;
        case '[':
          this._stepSpeed(-1);
          break;
        case ']':
          this._stepSpeed(1);
          break;
        case 'escape':
          if (!document.querySelector('.modal-backdrop.open, .drawer-backdrop.open') && !this._isInFullscreen()) {
            this.close();
          }
          break;
      }
    });
  }

  _stepSpeed(delta) {
    const opts = Array.from(this.speedSelect.options);
    const idx = Math.max(0, Math.min(opts.length - 1, this.speedSelect.selectedIndex + delta));
    this.speedSelect.selectedIndex = idx;
    this.player.playbackRate = parseFloat(opts[idx].value) || 1;
    this.showToast(`Playback speed: ${opts[idx].textContent}`);
  }

  _restoreSidebarSize() {
    const isCol = getComputedStyle(this.viewEl).flexDirection === 'column';
    this.resizerEl.setAttribute('aria-orientation', isCol ? 'horizontal' : 'vertical');
    if (isCol) {
      this.chatSidebar.style.width = '';
      const savedH = parseInt(localStorage.getItem('yt_chat_height') || '', 10);
      if (Number.isFinite(savedH) && savedH >= 130) {
        const maxH = Math.max(130, Math.round((this.viewEl.clientHeight || window.innerHeight) * 0.78));
        this.chatSidebar.style.height = `${Math.min(maxH, savedH)}px`;
      } else {
        this.chatSidebar.style.height = '';
      }
    } else {
      this.chatSidebar.style.height = '';
      const savedW = parseInt(localStorage.getItem('yt_chat_width') || '', 10);
      if (Number.isFinite(savedW) && savedW >= 180) {
        const maxW = Math.max(240, Math.round((this.viewEl.clientWidth || window.innerWidth) * 0.65));
        this.chatSidebar.style.width = `${Math.min(maxW, savedW)}px`;
      } else {
        this.chatSidebar.style.width = '';
      }
    }
  }

  _isInFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement || this.pseudoFullscreen);
  }

  _syncFullscreenUI() {
    const active = this._isInFullscreen();
    this.viewEl.classList.toggle('pseudo-fullscreen', this.pseudoFullscreen);
    if (this.fullscreenBtn) {
      this.fullscreenBtn.classList.toggle('active', active);
      this.fullscreenBtn.setAttribute('aria-pressed', String(active));
    }
    if (this.fullscreenLabelEl) {
      this.fullscreenLabelEl.textContent = active ? 'Exit Full' : 'Full + Chat';
    }
  }

  async toggleFullscreen() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch (_) {}
      this.pseudoFullscreen = false;
      this._syncFullscreenUI();
      return;
    }

    if (this.pseudoFullscreen) {
      this.pseudoFullscreen = false;
      this._syncFullscreenUI();
      return;
    }

    const req = this.viewEl.requestFullscreen || this.viewEl.webkitRequestFullscreen;
    if (req) {
      try {
        await req.call(this.viewEl);
        this._syncFullscreenUI();
        return;
      } catch (_) {}
    }
    this.pseudoFullscreen = true;
    this._syncFullscreenUI();
  }

  showHudTemporarily() {
    if (!this.isActive) return;
    this.stageEl.classList.add('hud-visible');
    if (this.hudHideTimer) clearTimeout(this.hudHideTimer);
    this.hudHideTimer = setTimeout(() => this.hideHudNow(), 2200);
  }

  hideHudNow() {
    if (this.hudHideTimer) {
      clearTimeout(this.hudHideTimer);
      this.hudHideTimer = null;
    }
    if (this.hudEl.matches(':hover')) return;
    this.stageEl.classList.remove('hud-visible');
  }

  toggleChat(forceShow = null) {
    const currentlyHidden = this.chatSidebar.classList.contains('collapsed');
    const show = forceShow === null ? currentlyHidden : forceShow;
    this.chatSidebar.classList.toggle('collapsed', !show);
    this.resizerEl.classList.toggle('collapsed', !show);
    this.toggleChatBtn.classList.toggle('active', show);
    this.toggleChatBtn.setAttribute('aria-pressed', String(show));
  }

  _startAutoPlayIfPending() {
    if (this.autoPlayPending) {
      this.autoPlayPending = false;
      this.player.play().catch(() => {});
    }
  }

  _tryRestorePosition() {
    if (!this.isRestoring || this.pendingRestoreTime <= 0) return false;
    if (isFinite(this.player.duration) && this.player.duration > 0 && this.pendingRestoreTime >= this.player.duration - 5) {
      this.isRestoring = false;
      this.pendingRestoreTime = 0;
      return false;
    }
    if (!this.player.seekable || this.player.seekable.length === 0) {
      return false;
    }
    if (Math.abs(this.player.currentTime - this.pendingRestoreTime) > 2) {
      this.player.currentTime = this.pendingRestoreTime;
    }
    return true;
  }

  _getLocalResume(key) {
    try {
      const map = JSON.parse(localStorage.getItem(LOCAL_POS_KEY) || '{}');
      const entry = map[key];
      return entry && typeof entry.t === 'number' ? entry.t : 0;
    } catch (_) {
      return 0;
    }
  }

  _setLocalResume(key, time) {
    try {
      const map = JSON.parse(localStorage.getItem(LOCAL_POS_KEY) || '{}');
      map[key] = { t: Math.round(time * 10) / 10, u: Date.now() };
      localStorage.setItem(LOCAL_POS_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  _clearProgress() {
    if (this.activeVideo) {
      fetch(`/api/history?id=${encodeURIComponent(this.activeVideo.id)}`, { method: 'DELETE' }).catch(() => {});
      this.onProgressSaved(this.activeVideo.id, 0);
    }
    if (this.activeLocalKey) {
      try {
        const map = JSON.parse(localStorage.getItem(LOCAL_POS_KEY) || '{}');
        delete map[this.activeLocalKey];
        localStorage.setItem(LOCAL_POS_KEY, JSON.stringify(map));
      } catch (_) {}
    }
  }

  saveProgress(force = false) {
    if (!this.isActive || this.isRestoring) return;
    const now = Date.now();
    if (!force && now - this.lastSavedWall < 3000) return;

    const pos = this.player.currentTime;
    const dur = isFinite(this.player.duration) ? this.player.duration : 0;
    if (!isFinite(pos) || pos < 5) return;

    this.lastSavedWall = now;
    if (dur > 0 && pos >= dur - 5) {
      this._clearProgress();
      return;
    }

    if (this.activeVideo) {
      this.onProgressSaved(this.activeVideo.id, pos);
      fetch('/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_id: this.activeVideo.id, position: pos, duration: dur }),
      }).catch(() => {});
    } else if (this.activeLocalKey) {
      this._setLocalResume(this.activeLocalKey, pos);
    }
  }

  async openLibraryVideo(video) {
    this._resetSource();
    this.activeVideo = video;
    this.activeLocalKey = null;
    this.isActive = true;

    this.pendingRestoreTime = video.progress?.position || 0;
    this.isRestoring = this.pendingRestoreTime > 0;
    this.autoPlayPending = true;

    this.titleEl.textContent = video.title || video.name;
    const parts = [];
    if (video.height) parts.push(`${video.height}p${video.fps ? video.fps : ''}`);
    if (video.vcodec) parts.push(video.vcodec.toUpperCase());
    this.metaEl.textContent = parts.join(' · ');

    this.player.src = `/stream?id=${encodeURIComponent(video.id)}`;
    this.player.playbackRate = parseFloat(this.speedSelect.value) || 1;
    this.chat.setOffset(video.chat_offset || 0, false);
    this.viewEl.classList.add('active');
    this._restoreSidebarSize();
    this.showHudTemporarily();

    if (video.chat) {
      this.chatLabelEl.textContent = 'Chat Paired';
      try {
        await this.chat.loadFromServer(video.chat.id, () => this.player.currentTime || 0);
      } catch (err) {
        this.showToast(`Chat load error: ${err.message}`);
        this.chat.clear();
      }
    } else {
      this.chatLabelEl.textContent = 'Attach Chat';
      this.chat.clear({ isLibraryVideo: true });
    }
  }

  openLocalVideoFile(file) {
    this._resetSource();
    this.activeVideo = null;
    this.activeLocalKey = `${file.name}:${file.size}`;
    this.isActive = true;

    this.pendingRestoreTime = this._getLocalResume(this.activeLocalKey);
    this.isRestoring = this.pendingRestoreTime > 0;
    this.autoPlayPending = true;

    this.titleEl.textContent = file.name;
    this.metaEl.textContent = 'Local File';
    this.chatLabelEl.textContent = 'Load Chat';

    this.objectUrl = URL.createObjectURL(file);
    this.player.src = this.objectUrl;
    this.viewEl.classList.add('active');
    this._restoreSidebarSize();
    this.showHudTemporarily();
    this.chat.clear({ isLibraryVideo: false });
  }

  async openLocalChatFile(file) {
    if (!this.isActive) return;
    this.chatLabelEl.textContent = 'Local Chat';
    await this.chat.loadFromLocalFile(file, () => this.player.currentTime || 0);
    this.showToast(`Loaded ${file.name}`);
  }

  async refreshPairedChat(video) {
    this.activeVideo = video;
    if (video.chat) {
      this.chatLabelEl.textContent = 'Chat Paired';
      await this.chat.loadFromServer(video.chat.id, () => this.player.currentTime || 0);
    } else {
      this.chatLabelEl.textContent = 'Attach Chat';
      this.chat.clear();
    }
  }

  _resetSource() {
    if (this.isActive) this.saveProgress(true);
    if (this.restoreFallbackTimer) {
      clearTimeout(this.restoreFallbackTimer);
      this.restoreFallbackTimer = null;
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.player.pause();
    this.player.removeAttribute('src');
    this.player.load();
    this.endedOverlayEl.classList.add('hidden');
    this.lastSavedWall = 0;
  }

  close() {
    if (this._isInFullscreen()) {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
      this.pseudoFullscreen = false;
      this._syncFullscreenUI();
    }
    this._resetSource();
    this.isActive = false;
    this.activeVideo = null;
    this.viewEl.classList.remove('active');
    this.onExit();
  }
}
