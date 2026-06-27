# Manga Reader Tauri

Offline local manga reader built with Tauri v2, React, Vite, and Tailwind CSS.

## Features

- Scans local folders directly and keeps the app database-free.
- Renders a dark desktop-style UI with a frameless custom title bar.
- Shows a high-density comic wall with generated cover thumbnails.
- Supports page preview, reader mode, keyboard navigation, and click navigation.
- Stores local parsing cleanup rules as JSON in the selected library folder.
- Uses local thumbnail and reader-image caches to keep later browsing faster.

## Requirements

- Windows 10 or Windows 11
- Node.js LTS
- Rust stable MSVC toolchain
- Visual Studio Build Tools with the C++ desktop workload

## Development

Install dependencies:

```powershell
npm install
```

Start the Tauri development app:

```powershell
npm run tauri dev
```

On Windows, the helper script also enters the Visual Studio build environment before starting Tauri:

```powershell
.\run-dev.bat
```

Build the frontend:

```powershell
npm run build
```

## Library Data

Choose the manga library root from inside the app. The scanner reads image files from the selected local folders and returns JSON data to the frontend; it does not use SQLite, MySQL, or any other database.

Parsing rules are saved as `.manga-reader-rules.json` inside the selected library folder. Generated image caches are stored in the app cache directory and can be cleared from the UI.
