# LanternDL

**Catch the link. Keep the signal.**

LanternDL turns [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) into a responsive download console that works across your local network. Start one CLI process, open its tokenized URL on your phone or another computer, and queue YouTube videos or playlists back to the host machine.

## Features

- YouTube video, Short, and playlist inspection
- Resolutions detected before download
- Best-quality, capped-quality, and MP3 audio modes
- One-at-a-time FIFO queue with progress, speed, ETA, logs, and cancellation
- Token-protected transfer of completed files back to the current client device
- Responsive UI with no frontend framework or bundler
- Strict TypeScript across the CLI, server, browser application, and tests
- Random access token enabled by default
- Argument-safe `yt-dlp` execution without shell interpolation
- Zero runtime npm dependencies

## Requirements

- Node.js 20 or newer
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp#installation)
- [`ffmpeg`](https://ffmpeg.org/download.html) for merging video/audio formats and MP3 conversion

On macOS with Homebrew:

```sh
brew install node yt-dlp ffmpeg
```

## Install and run

Clone the repository and start it directly:

```sh
git clone https://github.com/rushikeshg25/lanterndl.git
cd lanterndl
npm start
```

Or link the CLI globally during development:

```sh
npm link
lanterndl
```

LanternDL prints addresses similar to:

```text
LanternDL is glowing ✦

http://localhost:4545/?token=...
http://192.168.1.42:4545/?token=...
```

Open the `192.168...` address on a device connected to the same network. Downloads are written to `./downloads` on the machine running LanternDL.

## CLI options

```text
lanterndl [options]

-p, --port <number>      Port to listen on (default: 4545)
-o, --output <path>      Download directory (default: ./downloads)
    --host <address>     Bind address (default: 0.0.0.0)
    --no-auth            Disable access-token protection
-h, --help               Show help
-v, --version            Show the version
```

For example:

```sh
lanterndl --port 8080 --output /Volumes/Media/Incoming
```

## Security model

LanternDL listens on all local interfaces so other devices can reach it. By default, every control API requires the random token printed in the startup URL. Treat that URL like a password for the lifetime of the process.

The traffic itself is plain HTTP and is intended only for a trusted local network. Do not expose the port to the public internet. `--no-auth` is convenient for isolated networks but lets any reachable device create and cancel downloads.

## Development

There are no runtime packages to install. TypeScript is compiled into `dist/`, while the browser entry point is emitted into `public/`.

```sh
npm run build
```

Run the compiled test suite with:

```sh
npm test
```

The backend uses Node's standard HTTP server and spawns `yt-dlp` directly. Jobs live in memory, so restarting LanternDL clears the displayed history but does not remove downloaded files.

Completed jobs include a **Transfer to this device** control. Transfers stream directly from the host and support HTTP byte ranges, so large downloads do not need to be buffered in server memory. Playlist files are offered individually.

## Responsible use

Only download media you own or have permission to save. You are responsible for following copyright law and the source platform's terms.

## License

[MIT](LICENSE)
