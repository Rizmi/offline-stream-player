<div align="center">

# StreamVault — Offline Stream Player

**Download and watch YouTube & Kick livestreams offline with synchronized live chat replay—the way they actually aired.**

![Python](https://img.shields.io/badge/Python-3.9%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)
![Zero Build](https://img.shields.io/badge/Frontend-Vanilla%20ES%20Modules-F7DF1E?style=for-the-badge&logo=javascript&logoColor=111)
![Platforms](https://img.shields.io/badge/Sources-YouTube%20%7C%20Kick-E11D48?style=for-the-badge)
![Streaming](https://img.shields.io/badge/Streaming-HTTP%20206%20Range-22C55E?style=for-the-badge)
![License](https://img.shields.io/badge/License-MIT-9BA3B0?style=for-the-badge)

<br/><br/>

<img src="assets/preview-dashboard.png" alt="StreamVault Dashboard Preview" width="100%" />

</div>

---

## Why StreamVault?

When you download a livestream VOD to watch offline, you usually lose half the experience: **the live chat.** Standard media players like VLC or mpv only play the video, and even if you grab chat logs separately, there is no easy way to watch them together in sync.

**StreamVault** solves this end-to-end. It downloads both the stream and its full live chat replay (or fetches **chat-only** for streams you already have), pairs or merges split chats (even cross-platform like a YouTube VOD + Kick chat), and plays everything back in a theater view with real-time synchronized chat completely offline.

### Key Features

- **Cinematic Media Library:** Automatically scans your configured `DOWNLOAD_DIR`, generates cached `480px` thumbnails (`ffmpeg`) and stream metadata (`ffprobe`), surfaces `Chat` / `No Chat` status badges, tracks resume positions, and highlights a **Continue Watching** shelf with quick removal.
- **Built-In Web Downloader & Queue:** Paste any **YouTube** or **Kick** URL to probe available qualities and download **Video + Live Chat**, **Chat Only**, or **Video Only** directly from the dashboard with live speed, ETA, post-processing byte/elapsed-time heartbeats, expandable logs, two-click cancellation, and optional YouTube cookie support (browser cookies including Zen/Firefox/Chrome or `cookies.txt`).
- **Strict Drive Isolation & Local Image Cache:** All media files, `.part` fragments, `TMPDIR` temp files, thumbnails, metadata, watch history, Kick avatar lookups, and cached chat images (avatars, badges, emojis/emotes) stay strictly inside `DOWNLOAD_DIR` (`<DOWNLOAD_DIR>/.osp-cache/`)—fetched once and served offline thereafter.
- **Theater Watch View & LAN Streaming:** Smooth `HTTP 206 Partial Content` byte-range streaming for instant seeking on multi-hour 4K/1440p VODs, auto-hiding studio top HUD, **Video + Chat fullscreen (`Full + Chat`)**, mouse, touch & keyboard-accessible split resizing (portrait and landscape), playback speed control, server-synced auto-resume, and `--lan` mode to stream over local Wi-Fi to phones and other laptops.
- **Synchronized & Mergeable Chat Replay:** Supports raw YouTube `.live_chat.json` and Kick `.chat.json` (with chatter profile images), live **Sync offset** controls, 1-click chat pairing, **multi-part chat merging** (with `HH:MM:SS` or video-duration offset helper), timestamp click-to-seek, and an **Emotes: Off/On** toggle.

### Download Queue

Queue multiple YouTube or Kick downloads (Video + Chat, Chat Only, or Video Only) and track live speed, ETA, and progress from the dashboard:

<img src="assets/preview-queue.png" alt="StreamVault Download Queue" width="100%" />

### Theater Player & Synchronized Chat Replay

Watch streams in a distraction-free theater view with an auto-hiding top bar, playback speed controls, server-synced resume, and real-time chat replay:

<img src="assets/preview-player.png" alt="StreamVault Theater Player and Live Chat Replay" width="100%" />

---

## Quick Start

### 1. Prerequisites
- **Python 3.9+**
- **`ffmpeg` & `ffprobe`** on `PATH`
- **`yt-dlp`** (`pip install -r requirements.txt`)

```bash
git clone <your-repo-url> offline-stream-player
cd offline-stream-player
pip install -r requirements.txt
```

### 2. Configure `.env`
Copy `.env.example` to `.env` (gitignored) and set your target storage path:

```bash
cp .env.example .env
```

> **Note:** StreamVault reads `.env` directly with no hidden fallback defaults—if `.env` or a required key is missing, startup reports the exact missing variable.

### 3. Launch
**Linux / macOS:**
```bash
bash start.sh
```
**Windows:**
```bat
start.bat
```
*(Or run `python app.py` directly on any OS.)*

Open **`http://127.0.0.1:8765`** in your browser.

**Local Network (LAN) Streaming:**
Pass `--lan` to bind to `0.0.0.0` for that session and print your local network URL so you can watch from your phone or another laptop on the same Wi-Fi without editing `.env`:
```bash
bash start.sh --lan    # or: python3 app.py --lan / start.bat --lan
```

---

## Configuration Reference (`.env`)

| Variable | Example | Description |
| :--- | :--- | :--- |
| `DOWNLOAD_DIR` | `/mnt/Extras` | Root folder for all downloads, temp files, and `.osp-cache/` |
| `HOST` | `127.0.0.1` | Bind address for the HTTP server |
| `PORT` | `8765` | HTTP server port |
| `BROWSER` | `zen-browser` | Browser binary to launch on `start.sh` (optional if `AUTO_OPEN_BROWSER=false`) |
| `AUTO_OPEN_BROWSER` | `true` | Auto-open browser when starting via `start.sh` |
| `YT_QUALITY` | `bestvideo+bestaudio/best` | Default `yt-dlp` format selector (also editable via Settings dropdown) |
| `YT_FORMAT` | `mkv` | Default output container (`mkv`, `mp4`, `webm`) |
| `YT_CONCURRENT_FRAGMENTS` | `4` | `yt-dlp -N` concurrent fragment downloads |
| `YT_COOKIES_FROM_BROWSER` | *(optional)* | Browser to extract YouTube cookies from (`zen`, `firefox`, `chrome`, `chromium`, `brave`, `edge`, `vivaldi`, `opera`, `safari`) |
| `YT_COOKIES_FILE` | *(optional)* | Path to a Netscape `cookies.txt` file (overrides `YT_COOKIES_FROM_BROWSER` when set) |
| `KICK_CHAT_WORKERS` | `1` | Worker count for Kick chat history pagination |
| `KICK_REQUEST_DELAY` | `0.25` | Minimum delay (seconds) between Kick chat API requests |
| `THUMBNAIL_SEEK_SEC` | `120` | Seek timestamp (seconds) used for `ffmpeg` thumbnail extraction |

You can edit all of these directly from the **Settings** modal inside the web UI.

---

## Project Structure

```text
.
├── app.py              # Entrypoint (loads strict .env config & starts server)
├── start.sh            # Linux/macOS launcher (server + browser + NVIDIA VA-API env)
├── start.bat           # Windows launcher (reads .env, opens browser, runs app.py)
├── download_yt.sh      # Optional CLI wrapper -> python3 -m osp.downloader youtube
├── download_kick.sh    # Optional CLI wrapper -> python3 -m osp.downloader kick
├── .env.example        # Documented environment template
├── osp/
│   ├── config.py       # Strict .env parser & writer
│   ├── library.py      # Top-level media scanner, ffprobe/ffmpeg cache, history & pairings
│   ├── downloader.py   # Unified YouTube & Kick downloader + background job queue
│   ├── chat.py         # Chat parser & multi-part chat merger
│   ├── health.py       # Startup dependency & storage health checks
│   ├── image_cache.py  # Local disk cache for chat avatars, badges, and emojis
│   └── server.py       # ThreadingHTTPServer (206 range streaming + REST API)
└── static/
    ├── index.html      # Library Dashboard, Theater Watch View & Modals
    ├── styles.css      # Dark studio & mobile-responsive UI styling
    ├── app.js          # Library, Queue, Merge & Settings controller
    ├── watch.js        # Theater player, Video+Chat fullscreen, resize & resume sync
    └── chat.js         # Synced chat renderer, offset control & local image cache integration
```

---

## Keyboard Shortcuts (Watch View)

| Key | Action |
| :--- | :--- |
| `Space` / `k` | Play / Pause |
| `Left` / `Right` | Seek -5s / +5s |
| `j` / `l` | Seek -10s / +10s |
| `[` / `]` | Decrease / Increase playback speed |
| `m` | Mute / Unmute |
| `f` | Toggle Fullscreen |
| `c` | Show / Hide Chat Sidebar |
| `/` | Focus Library Search |
| `?` | Open Keyboard Shortcuts |

## CLI Usage (Optional)

```bash
bash download_yt.sh "<YOUTUBE_URL>" [DESTINATION_DIR] [--chat-only]
bash download_kick.sh "<KICK_URL>" [DESTINATION_DIR] [--chat-only]
```

## License

Licensed under the [MIT License](LICENSE).
