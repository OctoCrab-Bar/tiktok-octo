<div align="center">
  <img src="docs/banner.png?v=3" width="880" alt="TikTok Octo — Material Design 3 Expressive desktop shell for tiktok.com" />
</div>

<div align="center">
  <a href="https://github.com/octomood/tiktok-octo/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/octomood/tiktok-octo/ci.yml?style=flat&labelColor=211d30&label=ci" /></a>
  <a href="https://github.com/octomood/tiktok-octo/releases"><img alt="Release" src="https://img.shields.io/github/v/release/octomood/tiktok-octo?style=flat&color=d0bcff&labelColor=211d30&label=release" /></a>
  <a href="LICENSE"><img alt="License: GPL-3.0-only" src="https://img.shields.io/badge/license-GPL--3.0--only-8c84a9?style=flat&labelColor=211d30" /></a>
  <img alt="Design: MD3 Expressive" src="https://img.shields.io/badge/design-MD3%20Expressive-c5bddb?style=flat&labelColor=211d30" />
  <img alt="Electron" src="https://img.shields.io/badge/electron-45-564e70?style=flat&labelColor=211d30" />
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-linux%20%7C%20windows%20%7C%20macos-ddd2e0?style=flat&labelColor=211d30" />
</div>

<br />

<div align="center">
  <b>English</b> &nbsp;·&nbsp; <a href="README.ru.md">Русский</a>
</div>

<br />

**TikTok Octo** is an unofficial desktop client for TikTok: the official website,
login and all, wrapped in a frameless native Electron shell styled with
**Material Design 3 Expressive**. No browser chrome, no tabs, no address bar —
just a 52-pixel tonal title bar, a custom sidebar, **20 harmonious MD3 palettes**
(including System light/dark and AMOLED), a floating mini player and desktop
shortcuts that make sense.

> **Why a shell and not a "real" client?**
> TikTok gives third-party apps no access to the feed, the For You algorithm or
> publishing. The only route that respects the site is to render their own web
> client in a native window, which is exactly what this is: no signature spoofing
> and no protection bypass. A browser, shaped like an app.

<div align="center">
  <img src="docs/titlebar.png?v=2" width="820" alt="TikTok Octo MD3 Expressive title bar with brand mark, tonal navigation group, live page pill with unread badge, tool groups, Settings pill and window controls" />
  <br />
  <sub><i>The 52 px MD3 Expressive title bar: scalloped brand mark, tonal navigation group, live page pill with unread badge, playback &amp; chat tools, Settings pill and frameless window controls.</i></sub>
</div>

## Installation

Pre-built packages for all platforms are published on the
[GitHub Releases page](https://github.com/octomood/tiktok-octo/releases/latest):

- **Linux** — `AppImage` (`x86_64`), `.deb` (`amd64`) and `.rpm` (`x86_64`). When running from
  `AppImage`, **Settings → Application** has an **Install in applications**
  button that copies the binary to `~/.local/bin`, installs icons, adds an app
  menu entry and registers the `tiktok-octo://` handler without `sudo`.
- **Windows** — NSIS installer (`*-setup.exe`) and portable executable
  (`*-portable.exe`).
- **macOS** — universal `.dmg` / `.zip` for Apple Silicon and Intel.

The repository also includes packaging manifests for manual Linux builds:
[aur/](aur/) (`tiktok-octo-bin`, `tiktok-octo-git`) and [flatpak/](flatpak/).

## What's inside

### Material Design 3 Expressive & Appearance

|                                              |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **🎨&nbsp; MD3 Expressive UI**               | Frameless windows and child dialogs, tonal pill containers, grouped rounded cards, spring motion physics, expressive sliders, custom dropdowns (`md3-select`), wavy progress indicators and an MD3 context menu.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **🧭&nbsp; Custom sidebar**                  | Collapsible left app navigation rail with search and unread message badge; automatically collapses into a compact rail below 1100 px window width and hides TikTok's duplicate navigation rail.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **🌈&nbsp; 20 palettes &amp; custom colors** | **Octo Lavender** by default, 19 curated MD3 schemes, a **custom color picker** (primary, secondary, tertiary, surface and text with auto-harmony), **New theme on every launch**, Dark and **System** theme (including light mode when the OS is light) and true-black **AMOLED**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **🧪&nbsp; Iridescent color shift**          | Experimental smooth color-shift mode across the interface with configurable hue bounds and speed in **Settings → Experimental**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **🌸&nbsp; Octi AI Agent**                   | Experimental assistant powered by your own API key from any provider (OpenAI, OpenRouter, Gemini, Claude, DeepSeek, Groq, Mistral, xAI, Ollama, LM Studio or custom URL) in **Settings → Experimental**: live streaming with tool calling, visual screen/frame inspection &amp; image attachments (`Ctrl+V` / drag &amp; drop / frame capture), persistent multi-thread chats, long-term memory &amp; custom instructions, quick model switcher, wide drawer mode, `/slash` commands, message copy/edit/regenerate, watch stats &amp; download control, per-component UI customization, bundle authoring &amp; `.zip`/`.octoplugin` export, standalone-window UI plugin authoring with surgical file patching and runtime repair (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd>). |
| **🧩&nbsp; Component customizer**            | Full component studio in **Settings → Appearance → Components** (4 tabs: Topbar, Element, Style, Presets): custom buttons, dividers, badges, accent colors, drag-and-drop reordering and layout presets for the top bar; element picking by click or "Modified only" filter; gradients, glass blur, shadows/glow, border styles, padding, text case, hover effects, 60 searchable icons, interactive state preview, Undo/Redo, style copy/paste & batch apply, and JSON pack export/import.                                                                                                                                                                                                                                                                                       |
| **✨&nbsp; Material 3 on tiktok.com**        | Feed, tabs, buttons, search, cards, comments, chat, login screens, TikTok Studio, Business Suite, subframes and Shadow DOM match your chosen MD3 palette. Switch back to stock TikTok anytime in **Settings → Tweaks**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **🔤&nbsp; Shell &amp; site fonts**          | **Google Sans Medium** by default in the shell, with presets, any system font by name, or your own `.ttf` / `.otf` / `.woff` / `.woff2` file; `Inter` is applied cleanly across site text without touching SVG icons.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **💬&nbsp; Comments side panel**             | The video page's "You may like" column stays out of the way: the comment icon opens it, and a second click or <kbd>Esc</kbd> hides it again. Can be toggled in **Tweaks**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **🏅&nbsp; Community badges**                | Animated MD3 vector badges and custom image badges next to usernames in profiles, feeds, comments and chat. Clicking a badge opens a role/description card; synced from [badges.json](src/main/badges.json) and toggleable in **Tweaks**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **🗓️&nbsp; Publish date in feed**            | Shows each video's publish time next to the author's username in the feed (with exact date and time on hover) without extra network requests; toggleable in **Settings → Tweaks**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **🙈&nbsp; Numbers-free mode**               | Hides like, comment, share, view and follower counters across feeds, search and creator profiles; toggleable in **Settings → Tweaks** or via `Ctrl+K`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **♿&nbsp; Accessibility**                   | Focus rings on every control, focus containment in dialogs and the command palette, `prefers-reduced-motion`, ARIA roles and an RTL Arabic layout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

### Shell, Player & Viewing

|                                               |                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :-------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **🪟&nbsp; 52 px tonal title bar**            | Back / forward / reload / home, live page pill with unread count, quick playback &amp; tool groups, Settings pill and window controls. Dragging and double-click to maximise come for free.                                                                                                                                                                                                                                                                      |
| **🔐&nbsp; Real login &amp; profiles**        | Persistent `persist:octo-tiktok` session on disk plus isolated **Account profiles** — create and switch between accounts without restarting. Google, Apple, Facebook, X, VK, Kakao and LINE OAuth windows open on top of the app.                                                                                                                                                                                                                                |
| **🔎&nbsp; Find &amp; unified omnibox**       | <kbd>Ctrl</kbd>+<kbd>F</kbd> opens a compact tonal bar with a `1/3` counter (the page shifts down instead of being covered); <kbd>Ctrl</kbd>+<kbd>K</kbd> opens the omnibox across commands, open tabs, watch history, bookmarks, creator notes, `@profiles` and TikTok search (`Shift+Enter` opens in a tab).                                                                                                                                                   |
| **🗂️&nbsp; Mini-tabs ("Keep feed alive")**    | Creator profiles, search and TikTok Studio opened from the feed (plus middle-click, <kbd>Ctrl</kbd>+click and "Open in tab") open in lightweight tabs while keeping the feed at the exact same video and scroll position; toggle in **Settings → Page → Keep feed alive**.                                                                                                                                                                                       |
| **🎬&nbsp; PiP &amp; Floating player**        | Built-in mini player (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>) with always-on-top pin (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd>), hideable control bar for pure-video view (<kbd>F9</kbd> or bar button, peeks on top-edge hover), auto-advance, mouse wheel and vertical swipe switching, scrub bar and adaptive sizing, plus support for TikTok's native **Floating player** (Document PiP) in a separate window that keeps playing when minimized. |
| **📌&nbsp; Always on top, tray &amp; launch** | Keep the feed above your work (survives restarts), hide or close to tray, start minimized and launch on system startup.                                                                                                                                                                                                                                                                                                                                          |
| **🔇&nbsp; Sound &amp; equalizer**            | Instant mute with a click, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> or media keys, 0–200 % volume slider for `<video>` and `<audio>`, audio output picker, speech/music equalizer, volume normalization (compressor) and mono mode for one earbud.                                                                                                                                                                                                          |
| **⏯️&nbsp; Frame step &amp; A–B loop**        | Step frame-by-frame while paused (<kbd>,</kbd> / <kbd>.</kbd> or panel buttons), loop an A–B segment and keep playback speed locked between videos.                                                                                                                                                                                                                                                                                                              |
| **🖼️&nbsp; Picture &amp; captions**           | Brightness, contrast, warm tone, sharpness, GPU sharpness boost (WebGL upscaling and adaptive RCAS sharpening) and fit/fill. Captions toggle via the site's own button, while size, background and outline update without touching account settings.                                                                                                                                                                                                             |
| **🎞️&nbsp; Video quality**                    | Real stream resolution and bitrate plus HEVC support. On Linux, experimental VA-API hardware decoding in **Player** enables H.265 HD after a restart on supported GPUs.                                                                                                                                                                                                                                                                                          |
| **⏱️&nbsp; Sleep, focus &amp; ambient**       | Sleep timer (15/30/60 min, end of video or N videos with fade-out), idle auto-pause + `powerSaveBlocker`, **Focus mode** (15/25/50/90 min + breaks) and distraction-free **Ambient** mode on a second monitor.                                                                                                                                                                                                                                                   |
| **🚫&nbsp; Filters &amp; ad skip**            | Content filters by words, hashtags, authors, post types (**LIVE streams**, **photo carousels**) and video duration thresholds (shorter/longer than selected limits), plus optional **ad skipping** in the feed and PiP with a counter in **Settings → Viewing → Ads** (disabled by default).                                                                                                                                                                     |
| **🔳&nbsp; QR &amp; bar-only remote**         | Local offline QR code for the current video, plus **Bar only** mode — a compact remote without showing the page (title, play/pause, volume, PiP).                                                                                                                                                                                                                                                                                                                |
| **⌨️&nbsp; Keyboard, menu &amp; zoom**        | Player shortcuts (`J`/`L`, `K`/`Space`, `0–9`, `S`, `?`), arrow/wheel switching in fullscreen, remappable shortcut profiles, context menu with spellcheck and separate zoom sliders in **Settings → Page → Zoom**: interface scale (75–175 %) and video/page zoom (50–300 %).                                                                                                                                                                                    |

### Chat, Library & Media

|                                           |                                                                                                                                                                                                                                                                           |
| :---------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **💬&nbsp; Side chat**                    | "Messages" opens on the left and squeezes the feed by default: drag to resize (width is remembered) while the video keeps playing. Double-click opens the full messages page.                                                                                             |
| **🙂&nbsp; Chat images &amp; replies**    | Send your PNG/JPG/WebP/GIF files up to 8 MB into an open TikTok chat (including Business Suite) as photos — transparent backgrounds read like stickers. Insert saved **Quick replies** from the command palette or via `/slash` commands right in the chat input.         |
| **🔔&nbsp; Notifications**                | Native notification when the unread count in the page title grows; clicking opens "Messages". Includes "Do not disturb" schedule and "quiet while window is active".                                                                                                      |
| **📚&nbsp; Library, history &amp; notes** | Bookmarks with timecode, colored **tags** and note (with quick-jump markers right on the progress bar), built-in **offline player** for downloaded videos, watch-later queue, searchable **Watch history**, local **Creator notes &amp; tags**, and Markdown/JSON export. |
| **📊&nbsp; Statistics &amp; archive**     | Local daily/weekly watch time, video count and top authors (never sent anywhere), plus a one-file **My archive** ZIP with export and **merge-mode import** (bookmarks, notes, history, stats, settings and images).                                                       |
| **⬇️&nbsp; Downloads &amp; audio**        | Save via dialog or `{author}-{date}-{title}` template with per-author folders. Queue manager tracks progress, concurrency limit and pause, and can extract audio tracks via system `ffmpeg`.                                                                              |
| **✂️&nbsp; Snapshots &amp; annotator**    | Quick snapshot (<kbd>S</kbd> or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>) saves a PNG to Pictures and clipboard; a separate command opens the MD3 annotator (arrow, rectangle, blur).                                                                                |
| **🎞️&nbsp; Local GIF export**             | Export 3–10 s clips (5–15 fps, 320–640 px) to GIF completely offline without uploading anything.                                                                                                                                                                          |

### Plugins, Network & Privacy

|                                       |                                                                                                                                                                                                                                                                                                                                 |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **🧩&nbsp; Sandboxed plugins**        | Modal **Plugins** manager (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>): **Plugin Library** category (1-button GitHub install & update), local `.octoplugin` installs, live per-permission toggles for all 20 permissions, logs, rollback and [t.me/octo_plugins](https://t.me/octo_plugins).                                 |
| **🧪&nbsp; Custom page code**         | Optional isolated page CSS and JS (off by default with a warning and quick kill switch).                                                                                                                                                                                                                                        |
| **🌐&nbsp; Region, proxy &amp; DPI**  | 230 countries and territories with search (`Accept-Language`, `navigator.language`, timezone, geolocation, TikTok feed region), SOCKS5/HTTP proxy + local VPN proxy discovery, connection latency test and experimental **DPI bypass** (DNS-over-HTTPS + TLS ClientHello SNI splitting).                                        |
| **🗣️&nbsp; Language**                 | 12 UI languages (including RTL Arabic) and 22 TikTok site languages via documented `default_lang` cookie, `Accept-Language` and `navigator.language`.                                                                                                                                                                           |
| **💾&nbsp; Backups &amp; resilience** | JSON settings export/import (no cookies/chats/passwords), 8 daily auto-backups, atomic state writes, backoff retries, high-memory page reload, renderer crash recovery, safe mode, battery saver, **low-spec PC mode** and self-updater.                                                                                        |
| **⚡&nbsp; TikTok Web asset cache**   | Persistent disk cache for static UI assets (JS, CSS, fonts, icons, emojis, static JSON) with background revalidation and early page reveal on `dom-ready` (toggleable under **App → Interface & resources**).                                                                                                                   |
| **🛡️&nbsp; Privacy**                  | One-time camera/microphone permission prompt, clear breakdown of local storage with per-item deletion (including TikTok assets cache without signing out), sanitized diagnostics and detailed event logs (without cookies, tokens, chat contents or passwords), license list and an honest "not affiliated with TikTok" notice. |

### Settings & Find

The **Settings** overlay opens from the title-bar pill (or from the bottom sidebar
button when the title bar is hidden with <kbd>F9</kbd>, while **TikTok settings**
in the sidebar opens TikTok's own account settings) or with
<kbd>Ctrl</kbd>+<kbd>,</kbd> (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>)
over the feed: grouped sections live in the left rail (auto-collapsing on narrow
windows), setting cards sit on the right, and header search filters every
section at once.

<div align="center">
  <img src="docs/settings.png?v=2" width="820" alt="TikTok Octo MD3 Expressive Settings overlay with grouped navigation rail, search bar, and 20 harmonious color palettes" />
  <br />
  <sub><i>Settings overlay in Material Design 3 Expressive: grouped rail, instant search and 20 color palettes.</i></sub>
</div>

<br />

<div align="center">
  <img src="docs/findbar.png?v=2" width="820" alt="TikTok Octo MD3 Expressive find bar with match counter below the 52 px title bar" />
  <br />
  <sub><i>Find in page: the content shrinks smoothly below the tonal search bar, never covered.</i></sub>
</div>

## Region & proxy

TikTok derives a lot from where a request comes from. The **Region** section in
Settings changes what the browser tells the site — `Accept-Language`, the
language in `navigator`, the `Intl`/`Date` timezone, geolocation coordinates,
the `store-country-code` cookie and TikTok's web client region context — so the
recommendation feed adapts to the selected country even when the site UI
language or proxy location differs, and can route the session through a proxy
you provide.

On first launch an MD3 **setup wizard** opens: pick the interface language,
enable the built-in RU bypass (**VLESS + Reality**), or flip the “Use a proxy”
switch. You can skip it and reopen it later from the Region section or the command
palette.

- **Built-in bypass (RU)** — runs a local SOCKS5 tunnel used only by TikTok Octo
  without touching system-wide networking (`sing-box` is downloaded on demand with
  SHA-256 verification, live MB/speed progress, and instant cancel; when GitHub is
  unreachable, mirrors are tried automatically, and downloads use the system
  proxy/VPN or the proxy configured in settings):
  - **RU bypass (VLESS Reality, free)** — one-click mode that fetches fresh
    community VLESS + Reality nodes and uses native `sing-box` `urltest` to pick
    a fast live server that reaches TikTok. Limitation: nodes are public
    community relays (HTTPS to TikTok stays end-to-end encrypted, but exit nodes
    see SNI domains) — for maximum privacy and stability, paste your own key or
    subscription.
  - **Cloudflare WARP (free)** — one-click automatic registration via `sing-box`
    with local AmneziaWG junk pre-packets before WireGuard handshakes and
    endpoint/port rotation. Limitation: some ISPs block Cloudflare ranges
    entirely — use “RU bypass” or your own key in that case.
  - **Keys & subscriptions** — paste `vless://` (including Reality),
    `trojan://`, `ss://`, `hy2://`, `vmess://`, `tuic://`, `wg://`, unencrypted
    `happ://add/https://...` wrappers, or an HTTPS subscription URL (plain/base64
    URI lists, `sing-box` JSON configs, Clash/Mihomo YAML `proxies:`, with
    automatic fallback `User-Agent`) with **automatic best-node selection**
    (`urltest`), manual switching, and list refresh. Limitations: encrypted
    `happ://crypt*` links and `xhttp`/`splithttp` transport are not supported by
    the built-in `sing-box` engine. Keys and secrets are encrypted via the OS
    keystore when available and are never included in settings exports, backups,
    or logs.
- Presets: 230 countries and territories worldwide (with instant search in the
  dropdown and continent submenus in the tray, plus “View → Region” on macOS).
- The proxy field accepts `socks5://host:port`, `http://host:port` and
  `http://user:pass@host:port`. It applies to the whole TikTok session, including
  OAuth windows.
- The proxy login and password are used only by the live profile: settings
  export, backups and “My archive” get the address without them. After a move or
  restore, enter the password again. In the profile the password is encrypted
  when the system provides a key store; otherwise the file is closed to other
  users (`0600`).
- **Find a local proxy** checks the usual ports of already running clients:
  v2ray/Xray (10808, 10809), Clash/Mihomo (7890, 7891, 7897), Tor (9050), Privoxy
  (8118) and SOCKS5 (1080). A found address is verified with a real external IP
  request through that proxy. The app downloads nothing and ships no third-party
  servers: you need an installed and running VPN client.
- **DPI bypass (experimental)** — a mode without proxy, VPN or third-party
  servers: the local proxy resolves domains over **DNS-over-HTTPS** and splits
  the TLS `ClientHello` into valid TLS records inside the SNI so a network
  filter cannot read the hostname. The connection goes straight to TikTok and
  the choice persists across restarts. It helps only when a domain is blocked
  by name: if TikTok is unreachable by IP or restricted for your region, you need
  a proxy or VPN.
- **DNS (DoH) for bypass** (under **Experimental** and in the first-launch
  wizard) — choose a DoH resolver over the local tunnel:
  `dns.malw.link (SNI proxy)`, its `Cloudflare Gateway` mirror, `Comss.one DNS`,
  `AdGuard DNS`, `Quad9 DNS`, `Google DNS (8.8.8.8)`, `Cloudflare DNS (1.1.1.1)`,
  or a custom HTTPS DoH address. Off by default: `dns.malw.link` routes TikTok
  infrastructure domains through a third-party SNI proxy without splitting TLS
  records (unless DPI bypass is enabled separately); enabling any preset disables
  custom proxy and built-in bypass.
- **Check external IP** and **Connection test** run through the active session
  and bypass/proxy mode, showing latency and the IP/country TikTok sees.
- **Reset site data** removes TikTok cookies, HTTP/asset cache and storage after a
  confirmation. You will have to sign in again, and the site re-detects the
  region from the current IP. To clear only cached static assets without signing out, delete **TikTok assets cache** under **Privacy**.
- **The preset alone does not change your IP.** Without built-in bypass, a proxy
  or a system-wide VPN, the site still sees your real address.

## Language

The **Language** section in Settings and the macOS menu contain two independent
choices:

- **UI language** — menus, Settings overlay, tray, dialogs and the plugin
  manager. Available: Russian, English, Spanish, Portuguese (Brazil), German,
  French, Turkish, Indonesian, Vietnamese, Japanese, Korean and Arabic. Arabic
  switches the layout to right-to-left.
- **TikTok language** — the language of the site itself. The client sets the
  documented `default_lang` cookie, overrides `Accept-Language` and the
  `navigator` language, then reloads the page. 22 site languages are available,
  including English, Russian, Spanish, Portuguese, German, French, Italian,
  Turkish, Indonesian, Vietnamese, Japanese, Korean, Arabic, Thai, Hindi, Polish,
  Dutch, Ukrainian, both Chinese variants, Malay and Filipino.
- **Auto (like on the site)** removes the `default_lang` cookie and lets the
  site and the region preset decide.
- If a TikTok account stores its own language, the site may keep it: choose the
  language in TikTok's own settings. The client does not bypass that or pretend
  the cookie is an account-level language change.

## Side chat, images & stickers

### Side chat

Messages do not have to take the whole window on desktop. A single click on
«Messages» in the sidebar or header opens a panel on the left: by default it
squeezes the feed and the video keeps playing. The panel shares the main
window's session, so sign-in, theme and conversations are already there.

- **Width** — when opened, the panel fits itself to the messages page (up to
  980 px) so the conversation list, messages and the input are not clipped; when
  docked, the feed keeps at least 320 px. Opening a conversation inside the page
  fits the panel again. You can still drag the handle; double-click it to reset
  to 420 px.
- **Dock** — the "Chat squeezes the feed" switch; turning it off brings back the
  behaviour where the panel floats over the feed.
- **Custom chat interface** — by default the side chat renders in a native MD3
  Expressive UI powered by the hidden TikTok web engine, featuring search,
  Unread/Streaks filters, inline sticker & quick-reply (`/`) drawers, and
  clickable video cards. Toggle **«Custom chat interface»** in **Settings →
  Chat & window** (or click the globe button in the chat header) at any time
  to switch back to TikTok's standard web chat.
- **Double-click** on «Messages» (or a second click in a row) opens the regular
  messages page in the whole window.
- **Close the panel** with the speech-bubble button in the title bar,
  <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> or <kbd>Esc</kbd>.
- **Theme, font and cosmetics** — the same rules apply to the panel as to the
  feed: MD3 Expressive palette, dark or System theme, typography and hidden app
  promos. The site's global navigation is hidden inside the panel; links from a
  conversation to other TikTok pages open in the main window, external links go
  to the system browser.
- **Emoji** — known TikTok codes (46 English codes and Russian
  `[Глаза-сердечки]` → 😍) are automatically replaced across pages, including
  messages, reply previews, and the side chat. When the site's official emoji
  cache (`tt_official_emoji_catalog_v1`) is present, real TikTok emoji artwork
  is rendered; otherwise (and on load errors) Unicode approximations are used.
  Unknown codes and input fields are left intact.

### Chat images & stickers

TikTok's web client does not let you add custom images to its native sticker
panel, so custom stickers are still sent through the site's own upload path as a
regular photo/GIF — to the recipient it arrives as an image attachment rather
than a native TikTok sticker.

- **Menu** — click the smiley button in the title bar or open View → Images in
  chat.
- **Packs, favorites, recent & search** — «All», «Recent», «Favorites», and
  imported pack tabs; a search field appears once you have 6 or more stickers.
  You can import an entire folder as a pack right from the sticker panel, the
  View menu, or the command palette.
- **Save incoming stickers** — right-click any image or incoming sticker in
  chat → «Add to stickers». Content-based deduplication avoids duplicates;
  files live in the profile's `stickers/` directory.
- **Incoming sticker display** — enables the client-side display flag
  (`web_dm_sticker_msg_display`) and falls back to rendering sticker media in
  place of «message type isn't supported» placeholders whenever the server
  already included the image URL in message data.
- **Send** — open a conversation at `tiktok.com/messages` or in the side chat
  panel, then click a sticker in the menu or the command palette. The message
  composer is located in every frame (including Business Suite) and open or
  closed shadow root, and the attachment button is clicked with a trusted input
  event.
- **Native `BytedIM` sticker probe** — the command palette (`Ctrl+K`) offers
  read-only **«TikTok stickers diagnostics»** (summarizes sticker messages
  already loaded in session memory without chats or tokens) and **«Test sending
  TikTok sticker»**, which asks for explicit confirmation before testing
  whether the server accepts forwarding one existing sticker via `BytedIM`.

### Chat streaks (flames)

- **Server-verified only** — passively (read-only) observes streak updates
  already delivered to your open web chat session and caches them in
  `streaks.json` to show colored flame badges across TikTok's 5 day-milestone
  levels (yellow → orange → red → pink → purple for 3 / 10 / 30 / 100 / 200+
  days) in the conversation list and chat header. There is no fake local day counter: if TikTok's server does not send
  streak data to a web session, no badge is shown.
- **Limitations** — restoring an expired streak and Streak Pets are only
  available in the TikTok mobile app. To inspect what data the server actually
  exposes to your web session, run **«Chat streaks diagnostics»** from the
  command palette (copies an anonymized report without UIDs or text to the
  clipboard).

## Plugins

Plugins are small JavaScript packages (CommonJS or `.js`/`.mjs` ES modules with
`module: true`) running in an isolated hidden window with support for local
**WebAssembly**, **Web Workers** (`blob:`), and local HTTP `Range` streaming
(`octo.files.url`). They can add palette commands, live panel rows
(`ui.updatePanelRow`), top-bar buttons and live status widgets (`ui.toolbar`,
`ui.statusWidget`), sandboxed HTML windows plus docked sidebars and popovers
(`ui.window`, `ui.sidebar`, `ui.popover` — including transparent/always-on-top
windows, runtime `update()`, built-in `__octo_ui.css`, and expanded `octoPanel`
APIs), rich settings (`boolean`, `string`, `textarea`, `number`, `range`,
`select`, `color`, `tags`, `secret`, `action`, `section`, and conditional `showIf`),
up to **32 MB** storage (`getAll`/`setMany`), packaged assets (`octo.assets`),
timers (`octo.alarms`), mini-tab control (`octo.tabs` and
`target: 'active' | 'feed' | 'chat' | { tabId }`), stats (`octo.stats.get`),
`Ctrl+K` omnibox providers (`octo.omnibox`), inter-plugin services and event bus (`octo.services`, `octo.bus`),
chat `/slash` commands, chat state, and DM streaks (`octo.chat`, `octo.streaks`),
built-in package localization (`locales/*.json` and `octo.i18n.t`), plugin deep
links (`tiktok-octo://plugin/...` and `octo.onDeepLink`), loopback `127.0.0.1`
HTTP receiver for OAuth/OBS (`octo.net.listenLocal`), video seek-bar markers
(`playback.setMarkers`), interactive
dialogs (`ui.confirm`, `ui.prompt`, `ui.pick`), playback controls (up to 200%
volume, equalizer, normalize, mono, picture, A–B loop, PiP), silent batch
downloads up to **2 GB** (`downloads.downloadBatch`, `pickDirectory`, `exists`,
`subdir`, `conflictAction`, `silent: true`), streaming network requests and
WebSockets (`octo.net.stream`, `octo.net.ws.connect`), declarative `contentScripts`
(across feed, mini-tabs, and SPA transitions) and `page.runFile()`, bidirectional
page/chat RPC (`octoBridge` / `octo.page.handle/invoke`), media-stream observation
(`page:network`), session requests (`page:session`), multimodal & streaming Octi AI
(`octo.ai.complete({ image })` / `octo.ai.stream()`), live app state events
(`octo.app.onStateChange`), subdirectory dev hot-reload, runtime permission
prompts (`octo.permissions`), and universal auto-updates (`manifest.update`:
GitHub Releases or HTTPS JSON feed, plus `octo.updates`) — while preserving
`sandbox: true`, `contextIsolation: true`, no Node/filesystem access, and site
cookie/storage isolation.

The **Plugins** manager (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>) opens in
MD3 Expressive style with three tabs — **Installed**, **Plugin Library**, and
**Settings**: install from `.octoplugin` (including Drag & Drop), **Install by
URL / GitHub** (`owner/repo` or direct link), smart background auto-updates
(silent when permissions and hosts don't expand), built-in **Developer Mode**
(local dev folders, template generator, `.octoplugin` packer, DevTools for any
plugin/panel, live filterable logs, and «Copy API for AI» / `llms.txt`), plus
live switches and reset for all permissions.

Before installation the app validates the manifest and ZIP and shows a short
confirmation dialog with the requested permissions, network hosts and plugin
code. Once installed, every permission can be toggled on or off live from the
plugin card or reset back to manifest defaults. When updating from a file, the
dialog lists added permissions and hosts and warns about downgrades while
preserving plugin settings, storage and secrets.

Developer guide: [docs/plugins/README.md](docs/plugins/README.md) ·
Publishing rules: [docs/plugins/PUBLISHING.md](docs/plugins/PUBLISHING.md) ·
Example: [plugins/examples/hello-octo](plugins/examples/hello-octo).
Ready-made plugins: [plugins/shelf](plugins/shelf) (local bookmarks with hotkeys
and an on-page badge) and [plugins/gradient-frame](plugins/gradient-frame)
(configurable animated border).

The same guide is built into the app: `npm run docs:build` generates
`src/renderer/plugins-docs`, and the Documentation / Publishing rules items open
it in a local window. The static output can also be opened in a browser or hosted
anywhere.

```bash
npm run plugin:new                               # scaffold a new plugin
npm run plugin:dev                               # dev mode with hot reload
OCTO_PLUGIN_DEV_DIR="$PWD/plugins/examples" npm start
npm run plugin:pack                              # build .octoplugin and registry.json
npm run plugin:verify                            # verify package signatures
```

## Links and system menus

The `tiktok-octo://` scheme opens a video in the app:

```bash
xdg-open 'tiktok-octo://www.tiktok.com/@author/video/123'
```

`tiktok-octo://open?url=https%3A%2F%2Fwww.tiktok.com%2F...` works too, as does
a regular `https://www.tiktok.com/...` link passed as a launch argument. Other
hosts are rejected.

The task menu — Windows jump list, macOS dock menu and Linux launchers — offers
Picture-in-Picture, Messages and Mute. The app icon shows download progress, and
MPRIS exposes cover art and seeking.

The OS does not allow claiming `https://` for a single domain, but on Linux
the Application panel has an "Open TikTok links in client" toggle: the app
registers as the system `http`/`https` handler, intercepts `tiktok.com` links
(including `vm.tiktok.com` and `vt.tiktok.com`), and forwards all other URLs to
your previous default browser without raising the client window. To open from a
browser without changing the system handler, use the `tiktok-octo://` scheme.

## Shortcuts

| Keys                                                                                                            | Action                                                 |
| :-------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| <kbd>Alt</kbd>+<kbd>←</kbd> / <kbd>Alt</kbd>+<kbd>→</kbd>                                                       | Back / forward                                         |
| <kbd>Alt</kbd>+<kbd>Home</kbd>                                                                                  | Home                                                   |
| <kbd>Ctrl</kbd>+<kbd>F</kbd>                                                                                    | Find in page                                           |
| <kbd>Enter</kbd> / <kbd>Shift</kbd>+<kbd>Enter</kbd>, <kbd>F3</kbd> / <kbd>Shift</kbd>+<kbd>F3</kbd>            | Next / previous match                                  |
| <kbd>Esc</kbd>                                                                                                  | Close overlay, find, chat, leave PiP, leave fullscreen |
| <kbd>Ctrl</kbd>+<kbd>R</kbd> / <kbd>F5</kbd>                                                                    | Reload                                                 |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd>                                                                   | Reload, bypassing cache                                |
| <kbd>Ctrl</kbd>+<kbd>=</kbd> / <kbd>Ctrl</kbd>+<kbd>-</kbd> / <kbd>Ctrl</kbd>+<kbd>0</kbd>                      | Zoom in / out / reset                                  |
| <kbd>Ctrl</kbd>+<kbd>K</kbd>                                                                                    | Unified omnibox / command palette                      |
| <kbd>Ctrl</kbd>+<kbd>W</kbd> / <kbd>Ctrl</kbd>+<kbd>Tab</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd> | Close tab / next / previous tab                        |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>                                    | Settings                                               |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>                                                                   | Side chat                                              |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd>                                                                   | Mute / unmute                                          |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>                                                                   | Picture-in-picture                                     |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>←</kbd> / <kbd>→</kbd>                                                    | Previous / next video                                  |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>                                                                   | Screenshot (global, remappable)                        |
| <kbd>J</kbd> / <kbd>L</kbd>                                                                                     | Seek 10 seconds back / forward                         |
| <kbd>K</kbd> / <kbd>Space</kbd>                                                                                 | Pause / resume                                         |
| <kbd>,</kbd> / <kbd>.</kbd>                                                                                     | Step one frame back / forward (while paused)           |
| <kbd>0</kbd>–<kbd>9</kbd>                                                                                       | Jump to 0–90 % of the video                            |
| <kbd>S</kbd> / <kbd>?</kbd>                                                                                     | Screenshot (in feed) / keyboard hint                   |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>U</kbd>                                                                   | Open the current page in your browser                  |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd>                                                                   | Always on top                                          |
| <kbd>F9</kbd>                                                                                                   | Hide / show top bar                                    |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>                                                                   | Plugin manager                                         |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd>                                                                   | DevTools                                               |
| <kbd>Ctrl</kbd>+<kbd>Q</kbd> (on macOS <kbd>Cmd</kbd>+<kbd>W</kbd> closes window)                               | Quit application                                       |
| <kbd>F11</kbd>                                                                                                  | Fullscreen                                             |
| Media keys                                                                                                      | Play / pause, stop (mute), next / previous video       |

On macOS use <kbd>Cmd</kbd> instead of <kbd>Ctrl</kbd>. Everything except
<kbd>Esc</kbd>, media keys and the keyboard feed can be remapped in **Keys**:
standard, compact and custom profiles, with conflicts highlighted.

## Run from source

Requires **Node.js ≥ 20**:

```bash
git clone https://github.com/octomood/tiktok-octo.git
cd tiktok-octo

npm ci

# npm 12+ blocks install scripts, so the Electron binary is not fetched:
node node_modules/electron/install.js

npm start        # run
npm run dev      # run with page logs
```

## Build & release

```bash
npm run dist:linux   # AppImage + deb + rpm
npm run dist:win     # NSIS installer + portable
npm run dist:mac     # dmg + zip
```

Artifacts land in `dist/`. The app icon is `build/icon.png`
(source: `build/icon.svg`).

Pushing a `v*` tag triggers `.github/workflows/release.yml`: it builds all three
platforms (universal `dmg` and `zip` on macOS) and publishes the artifacts to
GitHub Releases, which is also what the in-app updater reads.

## Development

```bash
npm run lint          # eslint
npm run format:check  # prettier
npm run plugin:verify # verify official plugin signatures
npm run docs:build    # rebuild built-in plugin documentation
npm test              # Playwright tests on the real Electron app
npm run install:local # AppImage from the working tree + app-menu entry
```

`npm run install:local` builds a fresh version from the current files and updates
the local build entry (“TikTok Octo (локальная сборка)”) in the Linux app menu,
so changes can be checked without starting the app from a terminal. It publishes
nothing; if the app is already running, quit it first or the old instance will
be focused.

The test suite launches the app with a temporary profile and `about:blank` as the
home page, so it touches neither your session nor the network. On Linux `npm test`
re-launches itself under `Xvfb` (`scripts/run-tests.js`), so no app windows pop up
over your work; CI does the same. To watch the test run on a real display use
`OCTO_TEST_WINDOW=1 npm test`.

<details>
<summary>Project structure &amp; architecture notes</summary>

```
src/
  main/
    main.js            app lifecycle, IPC, media keys, single-instance lock
    app-context.js     shared window state and the main → title bar bridge
    window.js          BrowserWindow, geometry, close-to-tray
    window-chrome.js   shared frameless window chrome for all shell windows
    view.js            WebContentsView with the site, history, retries, fullscreen
    chat.js            side chat panel (docks and squeezes the feed by default)
    session.js         persistent session, permissions, media prompt, downloads
    profiles.js        isolated multi-account profiles
    md3-palettes.js    20 curated MD3 Expressive palettes and custom-color scheme generator
    ui-custom.js       shell component catalog, icon/font storage and overrides
    md3-site.js        Material Design 3 Expressive skin for tiktok.com
    cosmetics.js       site tweaks, typography, comments panel
    badges.js / badges.json
                       community username badges and role/user catalog
    ads.js             optional DOM-based feed ad skipping
    filters.js         content filters by words, hashtags and authors
    custom-code.js     isolated user CSS and JS
    region.js          region presets, Accept-Language, proxy & network test
    dpi-bypass.js      experimental DoH + TLS SNI splitting proxy
    region-catalog.js  230 countries and territories, locales and timezones
    region-preload.js  language/timezone/geolocation patches in the page
    player.js / sleep-timer.js
                       frame step, A–B loop, speed lock, equalizer, quality, sleep timer
    pip.js / document-pip.js
                       built-in mini player and Document Picture-in-Picture window
    library.js / history.js / creator-notes.js / stats.js
                       bookmarks, watch history, local author notes and stats
    stickers.js / replies.js / gif.js / annotator.js
                       chat images, quick replies, GIF export and annotator
    focus.js / ambient.js / bar-only.js
                       Focus mode, Ambient and Bar-only remote
    dialogs.js / context-menu.js
                       MD3 dialogs and shell/page context menu
    store.js           atomic JSON state in userData
    commands.js        command table behind every button, menu item and shortcut
    find.js            find in page
    shortcuts.js       before-input-event handling
    menu.js / tray.js / appimage-install.js / autostart.js
                       app menu, tray icon, Linux AppImage installer and autostart
    updates.js / logger.js / resilience.js
                       electron-updater, sanitized logger and crash recovery
    hardening.js       webContents guards for popups, drag-and-drop and navigation
    links.js / link-handler.js
                       external browser routing & Linux http/https handler
    shared.js          constants and URL predicates
    preload.js         window.octo bridge for the title bar
    plugin-host-preload.js / plugins-manager-preload.js
                       capability bridge for plugins and the manager
    locales/           11 UI translation files (plus built-in Russian)
    plugins/           plugin engine: manifest, ZIP, audit, installer, registry,
                       sandboxed hosts, manager window, trusted-keys and auto-updates
  renderer/
    index.html         title bar, sidebar, find bar and Settings overlay markup
    styles.css         MD3 Expressive styling, tokens and spring curves
    md3-select.js      accessible MD3 Expressive dropdown component
    theme-sync.js      theme/palette sync across shell and child windows
    ui-custom.js       live per-component shell overrides and settings editor
    titlebar.js        state, toasts, keyboard plumbing and settings navigation
    plugins.html / plugins.css / plugins.js
                       MD3 Expressive plugin manager
    app-dialog.* / context-menu.* / doc-pip.* / downloads.* / annotator.* /
    update.* / welcome.js / win-chrome.*
                       MD3 Expressive child windows and dialogs
    assets/            brand marks (octo-logo-mark, octo-logo-full) and MD3 shapes
test/                  ~67 Playwright specs covering shell, MD3 skin, player/PiP, chat,
                       plugins & security, region/DPI, i18n, a11y and site
plugins/
  examples/hello-octo  sample plugin
  shelf/               ready-made “Shelf” plugin: local bookmarks
  gradient-frame/      ready-made “Gradient Frame” cosmetic plugin
  packages/            built .octoplugin files
  registry.json        sample catalog
docs/plugins/          developer guide, publishing rules, built-in docs
scripts/               pack-plugin.js, pack-official-plugins.js, verify-plugin-packages.js,
                       plugin-keygen.js, create-plugin.js, plugin-dev.js,
                       build-plugin-docs.js, build-site-palettes.js, install-local.js,
                       release-notes.js, run-tests.js
aur/                   Arch Linux PKGBUILD manifests (bin and git)
flatpak/               Flatpak manifest and AppStream metadata
site/                  standalone static promo site (not included in dist/)
build/                 icon.svg / icon.png / entitlements.mac.plist
```

The site does not live in a `<webview>` or an `<iframe>` — it runs in a separate
`WebContentsView` pinned under the title bar. Our UI is an ordinary Electron page;
TikTok's content is an isolated process with no Node and `sandbox: true`. Its only
preload is `region-preload.js`: it applies the selected region's language,
timezone and geolocation patches in the main world, exposes nothing to the page
and keeps `contextIsolation` on. The site cannot reach our interface, and we steer
it only through `webContents`. Permissions are an explicit allowlist
(notifications, fullscreen, clipboard write, pointer lock, speaker selection,
storage access — plus camera/microphone `media` only after an explicit one-time
user prompt), granted only to `tiktok.com`; every other navigation goes to the
system browser.

Plugins are deliberately _not_ loaded into that view. Each one gets a hidden
`BrowserWindow` with `sandbox: true`, `contextIsolation: true`, an ephemeral
session, a custom `octo-plugin://` origin, a strict CSP and all network requests
cancelled at the session level. The plugin sees only the frozen `window.octo`
bridge; main validates every call against the plugin's active permissions (which
can be toggled anytime from the plugin card). Page CSS and page scripts are
executed against the site from main, the latter in an isolated world with its
own CSP (no direct network, no `eval`) and locks on cookies, site storage and
frames while allowing full DOM, `innerHTML` and CSS manipulation. Before
anything reaches disk, the package manifest is validated and shown to the user
in a short confirmation dialog.

Small things that took actual work:

- **User-Agent** is assembled from the Chromium version without the `Electron/…`
  token — otherwise some CDNs and pages behave differently than in plain Chrome.
- **Navigation history** is tracked by index instead of
  `navigationHistory.canGoBack()`. TikTok's SPA router marks entries as skippable,
  so the built-in `canGoBack()`/`goBack()` lie and silently do nothing. A step is
  performed with `goToIndex()`.
- **Deep profile links** come with `location.replace`, which collapses history to
  a single entry — "back" is genuinely unavailable there. That's the site's
  behaviour, not a client bug.
- **The find bar** lives in our renderer, but the search itself is
  `webContents.findInPage()`. The renderer reports its real height over IPC, so
  the site view is pushed down instead of being overlapped.
- **HTML fullscreen** is handled separately: on `enter-html-full-screen` the view
  stretches over the whole window and the title bar hides.
- **Region patches** live in a sandboxed preload because `Intl` and `Date` read
  the system timezone directly and page scripts start before our renderer can
  intervene. The function is serialized into the main world before the site's
  own scripts run; it exposes nothing back to the page.

</details>

## Known limits

### Platform & window

- On **Wayland** the compositor decides where the window goes and how big it is, so
  the saved geometry may be ignored. On X11, Windows and macOS it works as usual.
- **PiP** is our own mini player, so it does not need the desktop portal, though on
  Wayland the compositor may still ignore window size and position. **Global
  media keys** do depend on the portal and may not work on some setups (the app
  tells you when it can).
- The **tray** needs StatusNotifier on Linux; without it the app runs without an
  icon and cannot minimize to tray.
- **Unread badges** appear where the desktop supports them (macOS dock, Unity
  launcher); the count is read from the page title, not from private requests.
- **"Bar only" mode** keeps the site loaded: sound continues, but video is not
  drawn until the window returns to the normal mode.

### Player, video & media

- **Volume above 100 %**, the equalizer, volume normalization and mono go through Web Audio. They work
  for videos the site plays from its own origin (`blob:`) or with CORS enabled.
  When a video comes straight from another domain, the app keeps the normal
  volume and says so — otherwise Chromium would output silence.
- **Video quality** is set by TikTok itself: the web player serves H.264 at no
  more than 540p, while the HD variants are H.265. On Linux you can try to enable
  them with the "Hardware decoder" switch in **Player** (a restart is required):
  it needs a GPU and driver with VA-API, and if frames freeze, turn it back off.
  On Windows and macOS the system decoder works without this setting.
  Sharpness emphasises the edges of the received frame; it does not raise the
  resolution. The **"Sharpness boost"** switch in **Picture** runs GPU upscaling
  and adaptive sharpening via WebGL (like AMD FSR), though it cannot invent detail
  missing from the compressed stream, requires hardware WebGL and only applies to
  videos whose frames the browser allows reading (`blob:` or CORS); restricted
  videos stay as is.
- **Captions and the publish date** depend on TikTok's markup: the app looks for
  the caption button by signals on the page (without them captions are not
  toggled blindly), and reads the publish date from markup, card metadata or
  the video ID — leaving it empty only when unavailable (such as live streams
  or changed markup).
- **Focus mode** counts real playback only: nothing accumulates while paused or
  during a break. The overlay clears after the break or with <kbd>Esc</kbd>.
- **Ambient** without a second monitor stays on the current one: it just hides
  the interface and the sound.
- **Annotations** are an arrow, a rectangle and blur; there is no text or shape
  set yet.
- **GIF** covers up to 10 seconds and 60 frames, without sound; if the browser
  refuses to expose frames of a protected video, the export says so.
- **The download manager** shows the current session only: the list is empty
  after a restart while the files stay on disk. The file-name template falls back
  to the download date when the site does not expose the publish date. Audio
  extraction requires a system `ffmpeg` binary in `PATH`.

### Feed, chat & local data

- **Content filters and ad skipping** (off by default) inspect only the visible
  DOM: network traffic is not blocked, preloaded videos are not checked and
  TikTok markup changes can break a rule. Recommendations and account limits
  remain on TikTok's side.
- **Notifications** rely on the unread count in the page title: the type
  (message, like, comment) cannot be told apart, so the notification says
  "something new" and clicking it opens «Messages».
- **Images dropped on chat** are sent only from the «Messages» panel and arrive
  as regular photos (PNG/JPG/WebP/GIF up to 8 MB); photos in direct messages are
  not available in every region, and the client cannot work around that.
- **Quick replies** only insert text into the field; sending and edits are yours.
- **Library, history, notes, queue and statistics** live in the app's local
  state: no cross-device sync, moving them means exporting. **Auto-advance**
  works only for items opened from the queue. **My archive** is a snapshot at
  export time; restoring from it is not there yet.

### Updates, plugins & network

- **Auto-update** works only for packaged builds published through GitHub
  Releases (disabled automatically in Flatpak). On launch the app checks for a
  new release and offers to update; after consent the download runs in the
  background, then the app asks to restart. Under **Settings → Application →
  Update channel**, you can switch to **Dev (test builds)** to receive early
  pre-release builds from the `dev` branch.
- **Plugins are JavaScript and static assets** distributed through the built-in
  **Plugin Library** on GitHub (1-button install & update with SHA-256 checks and
  permission prompts) or as `.octoplugin` files (e.g. from
  [t.me/octo_plugins](https://t.me/octo_plugins)). Each plugin runs in a sandbox without Node or
  unrestricted disk access (the optional `files` permission grants only an
  isolated per-plugin folder up to 512 MB inside the profile plus explicit
  import/export dialogs), and every permission (including `page:script` and
  `network`) can be toggled on or off anytime in the plugin card. A plugin with
  `page:script` shares the DOM with the site, can read visible page content and
  send it over `network` if enabled — install only plugins you trust.
- **Custom JavaScript** runs in an isolated world: the site's JS is out of
  reach, but the DOM is shared, so the code can change or break the feed. Only
  enable your own trusted code.
- **Region presets** change browser-side signals only (locale, timezone,
  geolocation) and do not hide your real IP without your own proxy or VPN.

## Legal

The app's code is licensed under GPL-3.0-only. TikTok, its logos and its content
belong to TikTok Ltd. This project is not affiliated with TikTok, does not spoof
signatures or bypass technical protections. Region presets only align browser locale, timezone and geolocation; the optional proxy
routes traffic through an endpoint you choose. Your use of TikTok remains
subject to their terms and your local law. Do not publish builds in stores under
someone else's name and logo — for personal use there is nothing to worry about.

## Contributors

- **[@octomood](https://github.com/octomood)** — project creator
- **[Pasha Hatsune (@PashaHatsune)](https://github.com/PashaHatsune)** — development & bug hunting

<div align="center">
  <sub>Made with Material Design 3 Expressive, tonal surfaces and <code>WebContentsView</code>.</sub>
</div>
